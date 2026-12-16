/**
 * Capacidade de uma sprint: ÚNICO ponto que decide a capacidade (Capacidade da Sprint, Ocupação das
 * sprints concluídas, adapters e tela de administração). A decisão está em src/metrics/capacity-resolution.ts;
 * aqui ficam a leitura do Jira e do S3 e a materialização automática.
 *
 * Arquivos: config/capacity/{slug}/{sprintId}.json (por integrante) e config/capacity.json (legado, só leitura).
 */

import type { SquadConfig } from "@/config/squads";
import { businessDaysListBrt } from "@/lib/utils";
import { fetchAllSprints, fetchNextSprint, fetchOpenSprints, type OpenSprint } from "./jira-sprints";
import { loadCapacityConfig } from "./capacity-store";
import { ConfigConflictError, deleteConfig, readConfig, updateConfig, writeConfig } from "./config-store";
import { activeMembers, getGlobalHoursAt, getSquadTeam, type TeamMember } from "./squad-team";
import {
  decideSprintCapacity,
  type CapacityDecision,
  type LegacyCapacityEntry,
  type SprintCapacityConfig,
} from "@/metrics/capacity-resolution";
import { refreshSprintCapacity, validateActingRole, validateAllocationPct, type ActingRole, type SprintMemberCapacity } from "@/metrics/capacity";
import { availablePct, capToAvailable, describeElsewhere, sprintsOverlap, type ElsewhereAllocation } from "@/metrics/cross-squad-allocation";
import { listSquads } from "./squad-registry";
import { getCacheManager } from "@/cache/cache-manager";
import { invalidateBordo } from "./bordo-cache";

export type { SprintCapacityConfig } from "@/metrics/capacity-resolution";

/** Sprint de referência para a resolução. */
export interface CapacitySprintRef {
  id: number;
  name?: string;
  state: "closed" | "active" | "future";
  startDate?: string;
  /** Fim usado para os dias úteis automáticos (cada chamador mantém a data que já usava) */
  endDate?: string;
}

export interface ResolvedMember extends SprintMemberCapacity {
  name: string;
  avatarUrl?: string;
  inactiveInJira?: boolean;
  /** Desvinculado da squad (só aparece em configuração já gravada de sprint concluída) */
  removed?: boolean;
  /** % herdado (ou padrão) reduzido ao disponível nas outras squads */
  cappedToAvailable?: boolean;
}

/** Atuação da pessoa nas outras squads no mesmo período e quanto sobra para esta (sprint editável). */
export interface MemberAvailability {
  availablePct: number;
  elsewhere: ElsewhereAllocation[];
}

export interface ResolvedCapacity extends Omit<CapacityDecision, "members" | "materialize"> {
  sprintId: number;
  editable: boolean;
  /** Horas por dia: o valor global vigente na data de início da sprint */
  hoursPerDayDefault: number;
  /** Dias úteis pelas datas do Jira */
  autoBusinessDays?: number;
  inheritedFromSprintName?: string;
  members: ResolvedMember[];
  /**
   * Sprint editável: por accountId, o que a pessoa tem nas OUTRAS squads no mesmo período e o disponível aqui.
   * Quem não aparece tem 100% disponível.
   */
  availability?: Record<string, MemberAvailability>;
}

const SYSTEM_ACTOR = "sistema";
/** Quantas sprints anteriores procurar por configuração para herdar. */
const INHERIT_LOOKBACK = 8;
const sprintKey = (slug: string, sprintId: number) => `config/capacity/${slug}/${sprintId}.json`;

export async function getSprintCapacityConfig(slug: string, sprintId: number): Promise<SprintCapacityConfig | null> {
  return (await readConfig<SprintCapacityConfig>(sprintKey(slug, sprintId))).data;
}

/**
 * A sprint aceita ajuste? A VIGENTE e a PRÓXIMA (a futura de início mais cedo, com ou sem vigente), para o
 * administrador preparar a capacidade antes de a sprint começar. Concluídas e futuras mais distantes, não.
 */
async function isEditable(squad: SquadConfig, sprint: CapacitySprintRef): Promise<boolean> {
  if (sprint.state === "active") return true;
  if (sprint.state === "closed") return false;
  const next = await fetchNextSprint(squad.boardId);
  return next?.id === sprint.id;
}

/** Configuração por integrante da sprint anterior mais próxima (por data de início). */
async function findPreviousConfig(
  squad: SquadConfig,
  sprint: CapacitySprintRef
): Promise<{ sprintId: number; name: string; config: SprintCapacityConfig } | null> {
  const all = await fetchAllSprints(squad.boardId).catch(() => []);
  const startMs = sprint.startDate ? new Date(sprint.startDate).getTime() : Number.POSITIVE_INFINITY;
  const candidates = all
    .filter((s) => s.id !== sprint.id && new Date(s.startDate).getTime() < startMs)
    .sort((a, b) => new Date(b.startDate).getTime() - new Date(a.startDate).getTime())
    .slice(0, INHERIT_LOOKBACK);
  for (const s of candidates) {
    const config = await getSprintCapacityConfig(squad.slug, s.id);
    if (config) return { sprintId: s.id, name: s.name, config };
  }
  return null;
}

function enrich(members: SprintMemberCapacity[], team: TeamMember[], capped: string[] = []): ResolvedMember[] {
  const byId = new Map(team.map((m) => [m.accountId, m]));
  return members.map((m) => {
    const t = byId.get(m.accountId);
    return {
      ...m,
      name: t?.name ?? "Integrante",
      avatarUrl: t?.avatarUrl,
      inactiveInJira: t?.inactiveInJira,
      removed: !!t?.removedAt || !t,
      ...(capped.includes(m.accountId) ? { cappedToAvailable: true } : {}),
    };
  });
}

const ELSEWHERE_TTL_S = 60;

/**
 * Atuação de cada pessoa nas sprints das OUTRAS squads que acontecem no mesmo período da sprint (vigente e próxima
 * de cada squad; regra em cross-squad-allocation.ts). Cache de 60s; `fresh` para a validação ao salvar.
 */
export async function loadElsewhereAllocations(
  squad: SquadConfig,
  sprint: CapacitySprintRef,
  opts: { fresh?: boolean } = {}
): Promise<Map<string, ElsewhereAllocation[]>> {
  const cache = getCacheManager();
  const key = `elsewhere:${squad.slug}:${sprint.id}`;
  if (!opts.fresh) {
    const hit = cache.get<[string, ElsewhereAllocation[]][]>(key);
    if (hit) return new Map(hit);
  }
  const target = { state: sprint.state, startDate: sprint.startDate, endDate: sprint.endDate };
  const others = (await listSquads()).filter((s) => s.slug !== squad.slug && s.methodology === "sprint");
  const out = new Map<string, ElsewhereAllocation[]>();
  await Promise.all(
    others.map(async (other) => {
      const open = await fetchOpenSprints(other.boardId).catch(() => ({ active: null, next: null }));
      for (const s of [open.active, open.next]) {
        if (!s || !sprintsOverlap(target, s)) continue;
        // Valor em uso na outra squad (gravado ou herdado), sem gravar nada e sem cruzar de novo (evita recursão)
        const r = await resolveSprintCapacity(
          other,
          { id: s.id, name: s.name, state: s.state, startDate: s.startDate, endDate: s.endDate },
          { preview: true, crossSquad: false }
        ).catch(() => null);
        if (!r) continue;
        for (const m of r.members) {
          if (m.removed || m.allocationPct <= 0) continue;
          const list = out.get(m.accountId) ?? [];
          list.push({ squadSlug: other.slug, squadName: other.name, sprintName: s.name, allocationPct: m.allocationPct });
          out.set(m.accountId, list);
        }
      }
    })
  );
  cache.set(key, [...out], ELSEWHERE_TTL_S);
  return out;
}

function toAvailability(elsewhere: Map<string, ElsewhereAllocation[]>): { available: Map<string, number>; record: Record<string, MemberAvailability> } {
  const available = new Map<string, number>();
  const record: Record<string, MemberAvailability> = {};
  for (const [id, list] of elsewhere) {
    const pct = availablePct(list);
    available.set(id, pct);
    record[id] = { availablePct: pct, elsewhere: list };
  }
  return { available, record };
}

/**
 * Resolve a capacidade da sprint. Para sprint editável resolvida por herança ou padrão, grava a configuração
 * automaticamente (autor "sistema"), a menos que `materialize: false`.
 */
export async function resolveSprintCapacity(
  squad: SquadConfig,
  sprint: CapacitySprintRef,
  opts: {
    materialize?: boolean;
    /**
     * Prévia da PRÓXIMA sprint (Backlog estimado): resolve como se ela já fosse editável (herança da vigente,
     * horas vigentes na data de início dela), sem gravar nada.
     */
    preview?: boolean;
    /** false = não consulta as outras squads (uso interno, para não cruzar em recursão) */
    crossSquad?: boolean;
  } = {}
): Promise<ResolvedCapacity> {
  const [own, legacyAll, team, globalHours, editable] = await Promise.all([
    getSprintCapacityConfig(squad.slug, sprint.id),
    loadCapacityConfig(squad.slug).catch(() => ({} as Record<string, LegacyCapacityEntry>)),
    getSquadTeam(squad.slug),
    // Horas globais vigentes na DATA DE INÍCIO da sprint (sem data no Jira: hoje)
    getGlobalHoursAt(sprint.startDate ?? null),
    opts.preview ? Promise.resolve(true) : isEditable(squad, sprint),
  ]);
  // Prévia e sprint FUTURA não gravam nada sozinhas: a próxima só fica gravada quando o administrador salva o
  // ajuste, ou quando vira vigente. Assim ela acompanha a vigente (herança) até lá.
  if (opts.preview || sprint.state === "future") opts = { ...opts, materialize: false };
  const legacy = (legacyAll[String(sprint.id)] as LegacyCapacityEntry | undefined) ?? null;
  const defaultHours = globalHours;
  const previous = !own && editable ? await findPreviousConfig(squad, sprint) : null;
  const autoBusinessDays = sprint.startDate && sprint.endDate ? businessDaysListBrt(sprint.startDate, sprint.endDate).length : undefined;
  // Sprint editável: o que cada pessoa já tem nas outras squads no mesmo período (limite de 100% somando as squads)
  const cross =
    editable && opts.crossSquad !== false
      ? toAvailability(await loadElsewhereAllocations(squad, sprint).catch(() => new Map<string, ElsewhereAllocation[]>()))
      : null;

  let decision = decideSprintCapacity({
    sprintId: sprint.id,
    editable,
    autoBusinessDays,
    own,
    previous: previous ? { sprintId: previous.sprintId, config: previous.config } : null,
    legacy,
    activeMemberIds: activeMembers(team).map((m) => m.accountId),
    defaultHoursPerDay: defaultHours,
    squadTeamSize: squad.teamSize,
    available: cross?.available,
  });

  if (decision.materialize && opts.materialize !== false) {
    try {
      await writeConfig(sprintKey(squad.slug, sprint.id), decision.materialize, { actor: SYSTEM_ACTOR, ifNoneMatch: true });
    } catch (error) {
      if (error instanceof ConfigConflictError) {
        // Outra requisição materializou antes: usa o que foi gravado
        const saved = await readConfig<SprintCapacityConfig>(sprintKey(squad.slug, sprint.id), { fresh: true });
        if (saved.data) {
          decision = decideSprintCapacity({
            sprintId: sprint.id, editable, autoBusinessDays, own: saved.data, previous: null, legacy,
            activeMemberIds: [], defaultHoursPerDay: defaultHours, squadTeamSize: squad.teamSize,
          });
        }
      } else {
        // Falha ao gravar não impede o cálculo: o valor resolvido continua valendo nesta leitura
        console.error(`[capacity] Falha ao materializar a capacidade de ${squad.slug}/${sprint.id}:`, error);
      }
    }
  }

  const inheritedName =
    decision.inheritedFromSprintId === undefined
      ? undefined
      : previous?.sprintId === decision.inheritedFromSprintId
      ? previous.name
      : (await fetchAllSprints(squad.boardId).catch(() => [])).find((s) => s.id === decision.inheritedFromSprintId)?.name;

  const { members, materialize: _m, cappedMemberIds, ...totals } = decision;
  void _m;
  return {
    ...totals,
    sprintId: sprint.id,
    editable,
    hoursPerDayDefault: defaultHours,
    autoBusinessDays,
    inheritedFromSprintName: inheritedName,
    members: enrich(members, team.members, cappedMemberIds),
    ...(cross ? { availability: cross.record } : {}),
  };
}

/** Ajuste do administrador numa sprint editável. */
export interface CapacityAdjustment {
  /** Dias úteis à mão; null/ausente = automático pelas datas do Jira */
  businessDays?: number | null;
  /** `role` = atuação (função); null/ausente = não definida. As horas por dia são sempre o valor global. */
  members: { accountId: string; allocationPct: number; role?: ActingRole | string | null }[];
}

export class CapacityValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CapacityValidationError";
  }
}

/** Grava o ajuste (source = ajustada). Só sprint vigente ou próxima, só integrantes ativos da squad. */
export async function saveSprintCapacityAdjustment(
  squad: SquadConfig,
  sprint: CapacitySprintRef,
  adjustment: CapacityAdjustment,
  actor: string
): Promise<ResolvedCapacity> {
  if (!(await isEditable(squad, sprint))) {
    throw new CapacityValidationError("Só é possível ajustar a sprint vigente ou a próxima.");
  }
  const [team, globalHours] = await Promise.all([getSquadTeam(squad.slug), getGlobalHoursAt(sprint.startDate ?? null)]);
  const defaultHours = globalHours;
  const active = new Set(activeMembers(team).map((m) => m.accountId));
  const seen = new Set<string>();
  let members: SprintMemberCapacity[];
  try {
    members = adjustment.members.map((m) => {
      if (!active.has(m.accountId)) throw new CapacityValidationError("Há integrante que não está vinculado à squad.");
      if (seen.has(m.accountId)) throw new CapacityValidationError("Integrante repetido.");
      seen.add(m.accountId);
      const role = validateActingRole(m.role);
      return {
        accountId: m.accountId,
        allocationPct: validateAllocationPct(m.allocationPct),
        hoursPerDay: defaultHours,
        hoursOverride: false,
        ...(role ? { role } : {}),
      };
    });
  } catch (error) {
    if (error instanceof CapacityValidationError) throw error;
    throw new CapacityValidationError((error as Error).message);
  }
  let businessDays: number | undefined;
  if (adjustment.businessDays !== null && adjustment.businessDays !== undefined) {
    const d = Number(adjustment.businessDays);
    if (!Number.isInteger(d) || d < 1 || d > 30) throw new CapacityValidationError("Dias úteis devem ser um número inteiro de 1 a 30.");
    businessDays = d;
  }
  // Limite de 100% somando as squads (dado fresco, sem cache): o % não passa do disponível. Quem já estava acima
  // pode manter ou reduzir o valor EM USO (gravado ou herdado), mas não aumentar.
  const elsewhere = await loadElsewhereAllocations(squad, sprint, { fresh: true });
  const current = await resolveSprintCapacity(squad, sprint, { materialize: false, crossSquad: false });
  const savedPct = new Map(current.members.map((m) => [m.accountId, m.allocationPct]));
  const nameOf = new Map(team.members.map((m) => [m.accountId, m.name]));
  for (const m of members) {
    const list = elsewhere.get(m.accountId) ?? [];
    const max = availablePct(list);
    if (m.allocationPct > max && m.allocationPct > (savedPct.get(m.accountId) ?? -1)) {
      throw new CapacityValidationError(
        `${nameOf.get(m.accountId) ?? "Integrante"}: disponível ${max}% nesta sprint (${describeElsewhere(list)}). A atuação somando as squads não pode passar de 100%.`
      );
    }
  }
  const config: SprintCapacityConfig = { version: 2, source: "ajustada", members, ...(businessDays ? { businessDays } : {}) };
  await updateConfig<SprintCapacityConfig>(sprintKey(squad.slug, sprint.id), () => config, { actor });
  // Capacidade alterada: o Computador de Bordo da squad é refeito na próxima leitura (sem esperar o ciclo de 10 min)
  invalidateBordo(squad.slug);
  return resolveSprintCapacity(squad, sprint, { materialize: false });
}

/**
 * Integrantes ou horas padrão mudaram: reaplica nas sprints editáveis (vigente e próxima) já gravadas.
 * - Herdada ou padrão: refaz a herança (mesma regra da resolução).
 * - Ajustada: mantém os % e as atuações, atualiza as horas para o valor global, inclui novos a 100% e tira desvinculados.
 * Sprints concluídas nunca são tocadas.
 */
export async function refreshEditableSprintCapacity(squad: SquadConfig): Promise<void> {
  const open = await fetchOpenSprints(squad.boardId).catch(() => ({ active: null, next: null }));
  const sprints = [open.active, open.next].filter((s): s is OpenSprint => !!s);
  // Vigente primeiro: a próxima herda dela
  for (const s of sprints) await refreshOpenSprint(squad, s);
  // Integrantes ou horas alterados: o Computador de Bordo da squad é refeito na próxima leitura
  invalidateBordo(squad.slug);
}

async function refreshOpenSprint(squad: SquadConfig, editable: OpenSprint): Promise<void> {
  const key = sprintKey(squad.slug, editable.id);
  const own = await getSprintCapacityConfig(squad.slug, editable.id);
  if (!own) return; // sem configuração gravada: a próxima leitura já resolve com os dados atuais
  const [team, globalHours] = await Promise.all([getSquadTeam(squad.slug), getGlobalHoursAt(editable.startDate ?? null)]);
  const defaultHours = globalHours;
  const ids = activeMembers(team).map((m) => m.accountId);
  const ref: CapacitySprintRef = { id: editable.id, name: editable.name, state: editable.state, startDate: editable.startDate, endDate: editable.endDate };
  // Disponível de cada pessoa (100% − outras squads no mesmo período)
  const { available } = toAvailability(await loadElsewhereAllocations(squad, ref, { fresh: true }).catch(() => new Map<string, ElsewhereAllocation[]>()));

  if (own.source === "ajustada") {
    // Ajustada: mantém o % de quem continua; integrante NOVO entra com o disponível (não mais 100%)
    await updateConfig<SprintCapacityConfig>(
      key,
      (cur) => {
        if (!cur) return undefined;
        const before = new Set(cur.members.map((m) => m.accountId));
        const refreshed = refreshSprintCapacity(cur.members, ids, defaultHours);
        const newOnly = new Map([...available].filter(([id]) => !before.has(id)));
        return { ...cur, members: capToAvailable(refreshed, newOnly).members };
      },
      { actor: SYSTEM_ACTOR }
    );
    return;
  }
  const previous = await findPreviousConfig(squad, ref);
  const legacyAll = await loadCapacityConfig(squad.slug).catch(() => ({} as Record<string, LegacyCapacityEntry>));
  const decision = decideSprintCapacity({
    sprintId: editable.id,
    editable: true,
    own: null,
    previous: previous ? { sprintId: previous.sprintId, config: previous.config } : null,
    legacy: (legacyAll[String(editable.id)] as LegacyCapacityEntry | undefined) ?? null,
    activeMemberIds: ids,
    defaultHoursPerDay: defaultHours,
    squadTeamSize: squad.teamSize,
    available,
  });
  if (!decision.materialize) {
    // Sem integrantes nem herança (ex.: todos desvinculados): desfaz a materialização e volta à conta antiga
    await deleteConfig(key);
    return;
  }
  const next = decision.materialize;
  await updateConfig<SprintCapacityConfig>(key, (cur) => (cur && cur.source === "ajustada" ? undefined : next), { actor: SYSTEM_ACTOR });
}

/**
 * Capacidade das sprints concluídas exibidas no dashboard (Ocupação), resolvida antes do cálculo síncrono.
 * Usa as datas do período gravado (início e conclusão), as mesmas que a Ocupação já usava para os dias úteis.
 * Falha em uma sprint não derruba as outras: ela fica de fora e cai na conta antiga.
 */
export async function resolveCapacitiesForPeriods(
  squad: SquadConfig,
  periods: { period: { type: string; id?: number; startDate: string; endDate: string } }[]
): Promise<Map<number, { capacityHours: number; businessDays: number; headcount: number; fte: number; hoursPerDayTotal: number }>> {
  const out = new Map<number, { capacityHours: number; businessDays: number; headcount: number; fte: number; hoursPerDayTotal: number }>();
  await Promise.all(
    periods
      .filter((p) => p.period.type === "sprint" && p.period.id)
      .map(async (p) => {
        try {
          const r = await resolveSprintCapacity(
            squad,
            { id: p.period.id as number, state: "closed", startDate: p.period.startDate, endDate: p.period.endDate },
            { materialize: false }
          );
          out.set(r.sprintId, { capacityHours: r.capacityHours, businessDays: r.businessDays, headcount: r.headcount, fte: r.fte, hoursPerDayTotal: r.hoursPerDayTotal });
        } catch (error) {
          console.error(`[capacity] Falha ao resolver a capacidade de ${squad.slug}/${p.period.id}:`, error);
        }
      })
  );
  return out;
}
