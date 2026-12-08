import { getJiraClient } from "./jira-client";
import type { SquadConfig } from "@/config/squads";
import { fetchActiveSprint, fetchClosedSprints, type SprintData } from "./jira-sprints";
import { completeTruncatedChangelogs } from "./jira-changelog";
import { calculateSprintBurndown, doneAt, type BurndownIssue, type SprintBurndownResult } from "@/metrics/sprint-burndown";
import { resolveWindowStartMs } from "./live-sprint-metrics";
import { getSprintNamer } from "./sprint-display";
import { normalizeCanceledThenDone } from "@/metrics/sprint-scope";
import { resolveSprintCapacity } from "./capacity-resolver";
import { activeMembers, getSquadTeam } from "./squad-team";
import { CYCLE_TIME_END_STATUSES } from "@/config/status-mapping";
import { UNASSIGNED_ID, peopleAllocation, sprintAllocationHours, type AllocationSub, type ExecPerson } from "@/metrics/sprint-executive";

/** Link entre issues como o Jira devolve (só o que o app usa). */
export interface RawIssueLink {
  type?: { name?: string };
  inwardIssue?: { key: string; fields?: { status?: { name?: string } } };
  outwardIssue?: { key: string; fields?: { status?: { name?: string } } };
}

export interface RawSearchIssue {
  key: string;
  fields: {
    issuetype: { name: string; iconUrl?: string };
    status: { name: string };
    created: string;
    summary?: string;
    parent?: { key?: string; fields?: { summary?: string; status?: { name?: string }; issuetype?: { name?: string } } };
    timetracking?: { originalEstimateSeconds?: number };
    issuelinks?: RawIssueLink[];
    /** Campos extras pedidos por quem chama (ex.: Flagged) */
    [field: string]: unknown;
  };
  changelog?: {
    histories: {
      created: string;
      items: { field: string; from?: string | null; to?: string | null; fromString: string | null; toString: string | null }[];
    }[];
  };
}

interface SearchResponse {
  issues: RawSearchIssue[];
  nextPageToken?: string;
  isLast?: boolean;
}

export type BurndownMode = "cards" | "hours";

const IDS = (s?: string | null) => (s ? s.split(",").map((v) => v.trim()).filter(Boolean) : []);
export const EXCLUDED = `status not in (Cancelado, CANCELADO, Rejeitado, "Lista de Pendências")`;
export const STANDARD_TYPES = `(História, Story, Bug, Design, "Technical Debt", Kaizen, Task, Spike)`;
export const SUBTASK_TYPES = `(Sub-task, Subtarefa, "Sub-bug")`;
/**
 * Subtasks canceladas/rejeitadas: não contam como trabalho, mas as horas delas são descontadas da estimativa do
 * card pai (a estimativa do card costuma incluir subtasks que depois foram canceladas).
 */
export const CANCELED = `status in (Cancelado, CANCELADO, Rejeitado)`;
const CANCELED_STATUSES = new Set(["Cancelado", "CANCELADO", "Rejeitado"]);
/**
 * Subtask cujo card pai foi cancelado/rejeitado: também não é trabalho da sprint, mesmo que a subtask siga aberta
 * (ex.: CS-1300 cancelado com 9 subtasks abertas). Usa o status do pai que vem no campo "parent".
 */
export function hasCanceledParent(r: RawSearchIssue): boolean {
  const st = r.fields.parent?.fields?.status?.name;
  return !!st && CANCELED_STATUSES.has(st);
}

/** Busca paginada. Sem changelog (withChangelog = false) é bem mais leve: use quando só o estado atual importa. */
export async function searchAll(jql: string, fields: string[], withChangelog = true): Promise<RawSearchIssue[]> {
  const client = getJiraClient();
  const raw: RawSearchIssue[] = [];
  let nextPageToken: string | undefined;
  do {
    const body: Record<string, unknown> = { jql, fields, maxResults: withChangelog ? 50 : 100 };
    if (withChangelog) body.expand = "changelog";
    if (nextPageToken) body.nextPageToken = nextPageToken;
    const res: SearchResponse = await client.post<SearchResponse>("/rest/api/3/search/jql", body);
    raw.push(...res.issues);
    nextPageToken = res.isLast ? undefined : res.nextPageToken;
  } while (nextPageToken);
  // A busca devolve no máximo 40 históricos por issue: completa os cortados (status E campo Sprint)
  if (withChangelog) await completeTruncatedChangelogs(raw);
  return raw;
}

/** Transições de status e momento em que o item entrou na sprint (changelog do campo Sprint). */
export async function readHistory(r: RawSearchIssue, sprintId: number) {
  const histories = r.changelog?.histories ?? [];
  let transitions = histories.flatMap((h) =>
    h.items
      .filter((i) => i.field === "status" && i.fromString && i.toString)
      .map((i) => ({ timestamp: h.created, fromStatus: i.fromString as string, toStatus: i.toString as string }))
  );
  transitions.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  // Cancelado por engano e depois concluído: a conclusão vale no momento do cancelamento (mesma regra da Vazão)
  if (CYCLE_TIME_END_STATUSES.has(r.fields.status.name)) transitions = normalizeCanceledThenDone(transitions).transitions;
  // 1ª mudança do campo Sprint que passa a conter o id e antes não continha
  const sid = String(sprintId);
  let sprintAddedAt: string | undefined;
  const sorted = [...histories].sort((a, b) => new Date(a.created).getTime() - new Date(b.created).getTime());
  for (const h of sorted) {
    const hit = h.items.find((i) => i.field === "Sprint" && IDS(i.to).includes(sid) && !IDS(i.from).includes(sid));
    if (hit) {
      sprintAddedAt = h.created;
      break;
    }
  }
  return { transitions, sprintAddedAt };
}

/** Responsável do Jira (campo assignee) com a foto 48x48. Sem responsável: null. */
export function readAssignee(value: unknown): ExecPerson | null {
  const a = value as { accountId?: string; displayName?: string; avatarUrls?: Record<string, string> } | null | undefined;
  if (!a?.accountId) return null;
  return { accountId: a.accountId, name: a.displayName || "Sem nome", avatarUrl: a.avatarUrls?.["48x48"] || a.avatarUrls?.["32x32"] };
}

export interface BurndownPersonOptions {
  /**
   * Filtro por colaborador (responsável ATUAL no Jira): accountId, ou UNASSIGNED_ID ("") para "Sem responsável".
   * Ausente = time todo.
   */
  person?: string;
  /** Devolver a lista de pessoas com itens na sprint (só para quem pode usar o filtro) */
  includePeople?: boolean;
  /**
   * Sprint do Burndown: a vigente ou uma das 2 últimas encerradas (regra de negócio). Ausente = a vigente;
   * sem vigente, a encerrada mais recente.
   */
  sprintId?: number;
}

/** Sprints que o Burndown aceita: vigente e as 2 últimas encerradas (mais recente primeiro). */
export interface BurndownSprintOption {
  id: number;
  name: string;
  state: "active" | "closed";
  startDate: string;
  /** Fim: o do Jira (vigente) ou o encerramento (encerrada) */
  endDate: string;
}

export interface SprintBurndownResponse extends SprintBurndownResult {
  /** Pessoas com itens na sprint (cards ou subtasks), "Sem responsável" por último; só com includePeople */
  people?: ExecPerson[];
  /** Pessoa filtrada (null = time todo) */
  person?: ExecPerson | null;
  sprintState: "active" | "closed";
  /** Opções do seletor de sprint */
  availableSprints: BurndownSprintOption[];
}

export class BurndownSprintNotAllowedError extends Error {
  constructor(sprintId: number) {
    super(`A sprint ${sprintId} não está entre as do Burndown (vigente e as 2 últimas encerradas da squad).`);
    this.name = "BurndownSprintNotAllowedError";
  }
}

/** Quantas sprints encerradas o Burndown oferece além da vigente. */
export const BURNDOWN_CLOSED_SPRINTS = 2;

/**
 * Burndown da sprint vigente — SEMPRE em tempo real (sem cache).
 * - cards: standard issues (quantidade de cards)
 * - hours: Sub-task e Sub-bug, pelo Original Estimate em horas. Subtask entra no escopo no momento mais tardio
 *   entre a criação dela e a entrada do card pai (ou dela) na sprint; sai do restante quando é concluída.
 *   Lista também as subtasks da sprint sem estimativa (todas precisam estar estimadas).
 *
 * Filtro por colaborador (regra de negócio; responsável ATUAL do Jira, sem histórico de troca):
 * - cards: itens = cards E subtasks em que a pessoa é a responsável (cada item vale 1), mesma noção de "Itens"
 *   da coluna Engenheiros do Resumo executivo;
 * - hours: mesma divisão de horas da coluna Engenheiros (peopleAllocation): horas da subtask vão para o
 *   responsável da subtask; o que a estimativa do card passa da soma das subtasks vai para o responsável do card.
 *   A soma das pessoas = total do time.
 */
export async function fetchSprintBurndown(
  squad: SquadConfig,
  issueTypeFilter?: (type: string) => boolean,
  mode: BurndownMode = "cards",
  opts: BurndownPersonOptions = {}
): Promise<SprintBurndownResponse | null> {
  if (squad.methodology !== "sprint") return null;
  const [active, closed, namer] = await Promise.all([
    fetchActiveSprint(squad.boardId),
    fetchClosedSprints(squad.boardId, BURNDOWN_CLOSED_SPRINTS).catch(() => []),
    getSprintNamer(),
  ]);
  // Encerrada: fim = encerramento (completeDate), mesma regra de datas das sprints concluídas
  const endOf = (s: SprintData) => (s.state === "closed" ? s.completeDate || s.endDate : s.endDate);
  const options = [...(active ? [active] : []), ...closed];
  const availableSprints: BurndownSprintOption[] = options.map((s) => ({
    id: s.id,
    name: namer(s.name, s.startDate),
    state: s.state === "active" ? "active" : "closed",
    startDate: s.startDate,
    endDate: endOf(s),
  }));
  const sprint = opts.sprintId !== undefined ? options.find((s) => s.id === opts.sprintId) : options[0];
  if (opts.sprintId !== undefined && !sprint) throw new BurndownSprintNotAllowedError(opts.sprintId);
  if (!sprint) return null;
  const isClosed = sprint.state === "closed";
  // Nome no padrão "Sprint N - RN"
  const sprintInfo = { id: sprint.id, name: namer(sprint.name, sprint.startDate), startDate: sprint.startDate, endDate: endOf(sprint) };
  // Instante de leitura: agora (vigente) ou o encerramento (encerrada: o que veio depois não conta nela)
  const asOf = isClosed ? new Date(endOf(sprint)) : new Date();
  const meta = { sprintState: (isClosed ? "closed" : "active") as "active" | "closed", availableSprints };
  // Mesma janela do Computador de Bordo: fechamento da sprint anterior (até 72h antes do start)
  const windowStartMs = await resolveWindowStartMs(squad.boardId, sprint);
  const filterPerson = opts.person !== undefined;
  // Subtasks são necessárias no modo horas, no filtro por pessoa (itens) e para montar a lista de pessoas
  const needSubs = mode === "hours" || filterPerson || !!opts.includePeople;

  // Standard issues: base do modo cards e, no modo horas, de quando cada card pai entrou na sprint
  const standardRaw = await searchAll(
    `project = "${squad.project}" AND sprint = ${sprint.id} AND issuetype in ${STANDARD_TYPES} AND ${EXCLUDED}`,
    ["issuetype", "status", "created", "timetracking", "assignee"]
  );
  const standard: BurndownIssue[] = [];
  const cardEstimate = new Map<string, number>();
  const assigneeOf = new Map<string, ExecPerson | null>();
  for (const r of standardRaw) {
    const { transitions, sprintAddedAt } = await readHistory(r, sprint.id);
    standard.push({ key: r.key, issueType: r.fields.issuetype.name, status: r.fields.status.name, created: r.fields.created, transitions, sprintAddedAt });
    cardEstimate.set(r.key, (Number(r.fields.timetracking?.originalEstimateSeconds) || 0) / 3600);
    assigneeOf.set(r.key, readAssignee(r.fields.assignee));
  }

  const parents = new Map(standard.map((p) => [p.key, p]));
  const subs: BurndownIssue[] = [];
  const subParent = new Map<string, string>();
  const unestimated: string[] = [];
  if (needSubs) {
    const subsRaw = await searchAll(
      `project = "${squad.project}" AND sprint = ${sprint.id} AND issuetype in ${SUBTASK_TYPES} AND ${EXCLUDED}`,
      ["issuetype", "status", "created", "parent", "timetracking", "assignee"]
    );
    for (const r of subsRaw) {
      // Card pai cancelado/rejeitado: a subtask não conta (nem na lista de sem estimativa)
      if (hasCanceledParent(r)) continue;
      const parentKey = r.fields.parent?.key;
      const parent = parentKey ? parents.get(parentKey) : undefined;
      // Mesmo filtro de tipos da tela: a subtask segue o tipo do card pai
      const parentType = parent?.issueType || r.fields.parent?.fields?.issuetype?.name;
      if (issueTypeFilter && parentType && !issueTypeFilter(parentType)) continue;

      const seconds = Number(r.fields.timetracking?.originalEstimateSeconds) || 0;
      const { transitions, sprintAddedAt } = await readHistory(r, sprint.id);
      const parentAdded = parent ? parent.sprintAddedAt : undefined;
      const parentDoneMs = parent ? doneAt(parent) : null;
      const scopeMs = Math.max(
        new Date(r.fields.created).getTime(),
        sprintAddedAt ? new Date(sprintAddedAt).getTime() : 0,
        parentAdded ? new Date(parentAdded).getTime() : 0
      );
      const assignee = readAssignee(r.fields.assignee);
      assigneeOf.set(r.key, assignee);
      // Sem estimativa: só as do time todo ou as da pessoa filtrada
      if (seconds <= 0 && (!filterPerson || (assignee?.accountId ?? UNASSIGNED_ID) === opts.person)) unestimated.push(r.key);
      if (parentKey) subParent.set(r.key, parentKey);
      subs.push({
        key: r.key,
        issueType: r.fields.issuetype.name,
        status: r.fields.status.name,
        created: r.fields.created,
        transitions,
        sprintAddedAt: new Date(scopeMs).toISOString(),
        parentDoneAt: parentDoneMs !== null ? new Date(parentDoneMs).toISOString() : undefined,
        weight: seconds / 3600,
      });
    }
  }

  const startMs = new Date(sprint.startDate).getTime();
  // Mesma janela da Vazão (pode passar do início, ver windowStartFromCloses)
  const winMs = windowStartMs;
  const isPrior = (d: number | null) => d !== null && d < winMs;
  const idOf = (key: string) => assigneeOf.get(key)?.accountId ?? UNASSIGNED_ID;
  const typedCards = issueTypeFilter ? standard.filter((i) => issueTypeFilter(i.issueType)) : standard;

  // Pessoas com itens NESTA sprint, sem o que foi concluído antes da janela. Mesma base de cada modo:
  // cards = cards do filtro de tipos + subtasks; horas = todos os cards com horas (a conta de horas do time inclui
  // a estimativa dos cards de qualquer tipo) + subtasks. Assim a soma das pessoas sempre fecha com o time.
  const people = opts.includePeople
    ? await capacityPeople(squad, sprint, () =>
        listPeople([...(mode === "hours" ? standard : typedCards), ...subs].filter((i) => !isPrior(doneAt(i))), assigneeOf)
      )
    : undefined;
  // Integrante da capacidade sem itens na sprint: nome vem da lista
  const person = filterPerson
    ? people?.find((p) => p.accountId === opts.person) ?? personOf(opts.person as string, assigneeOf)
    : null;
  const extra = { ...(people ? { people } : {}), person, ...meta };

  if (mode === "cards") {
    const issues = filterPerson
      ? [...typedCards, ...subs.map((s) => ({ ...s, weight: undefined }))].filter((i) => idOf(i.key) === opts.person)
      : typedCards;
    return { ...calculateSprintBurndown(issues, sprintInfo, asOf, "cards", { windowStartMs }), ...extra };
  }

  // Mesma base do Resumo executivo e da Capacidade: comprometido DESTA sprint (sprintAllocationHours).
  // Em cada instante t entram só os itens que já estavam no escopo, e "concluído" só o que já tinha sido concluído.
  // Concluído na lacuna (janela até o start) conta na nova sprint, queimando logo após o início
  const norm = (d: number | null) => (d !== null && d <= startMs ? startMs + 1 : d);
  const scopeOf = (i: BurndownIssue) => new Date(i.sprintAddedAt || i.created).getTime();
  const cardItems = standard
    .map((c) => ({ c, doneMs: doneAt(c) }))
    .filter((x) => !isPrior(x.doneMs))
    .map((x) => ({
      scope: scopeOf(x.c),
      card: { key: x.c.key, estimateHours: cardEstimate.get(x.c.key) ?? 0, doneAtMs: norm(x.doneMs), assignee: assigneeOf.get(x.c.key) ?? null },
    }));
  const subItems: { scope: number; sub: AllocationSub & { assignee?: ExecPerson | null } }[] = subs.map((s) => ({
    scope: scopeOf(s),
    sub: { key: s.key, parentKey: subParent.get(s.key) ?? null, hours: s.weight ?? 0, doneAtMs: doneAt(s), assignee: assigneeOf.get(s.key) ?? null },
  }));
  // Canceladas/rejeitadas: entram em todo instante, só para descontar da estimativa do card pai
  const canceledRaw = await searchAll(
    `project = "${squad.project}" AND sprint = ${sprint.id} AND issuetype in ${SUBTASK_TYPES} AND ${CANCELED}`,
    ["parent", "timetracking"],
    false
  );
  for (const r of canceledRaw) {
    const parentKey = r.fields.parent?.key;
    if (!parentKey || !parents.has(parentKey)) continue;
    subItems.push({
      scope: -Infinity,
      sub: { key: r.key, parentKey, hours: (Number(r.fields.timetracking?.originalEstimateSeconds) || 0) / 3600, doneAtMs: null, canceled: true },
    });
  }
  const itemsAt = (t: number) => {
    const cardsT = cardItems
      .filter((x) => x.scope <= t)
      .map((x) => ({ ...x.card, doneAtMs: x.card.doneAtMs !== null && x.card.doneAtMs <= t ? x.card.doneAtMs : null }));
    // Subtask feita antes da janela (sprint anterior) sempre entra: só serve para descontar da estimativa do card
    const subsT = subItems
      .filter((x) => isPrior(x.sub.doneAtMs) || x.scope <= t)
      .map((x) => {
        const d = x.sub.doneAtMs;
        if (d === null || isPrior(d)) return x.sub;
        const n = norm(d) as number;
        return { ...x.sub, doneAtMs: n <= t ? n : null };
      });
    return { cardsT, subsT };
  };
  const allocationAt = filterPerson
    ? (t: number) => {
        // Horas da pessoa no instante t, pela mesma divisão da coluna Engenheiros
        const { cardsT, subsT } = itemsAt(t);
        const p = peopleAllocation(cardsT, subsT, isPrior).find((x) => x.accountId === opts.person);
        return p ? { total: p.allocatedHours, done: p.doneHours } : { total: 0, done: 0 };
      }
    : (t: number) => {
        const { cardsT, subsT } = itemsAt(t);
        return sprintAllocationHours(cardsT, subsT, isPrior);
      };

  return { ...calculateSprintBurndown(subs, sprintInfo, asOf, "hours", { windowStartMs, allocationAt }), unestimated, ...extra };
}

/**
 * Escopo em cards de uma sprint qualquer da squad (Arrival do Computador de Bordo): comprometidos no início +
 * adicionados durante, com a MESMA conta do Burndown em cards (janela da sprint, filtro de tipos, trabalho concluído
 * antes da janela fora). Concluída: lida até o encerramento; vigente: até agora.
 */
export async function fetchSprintCardScope(
  squad: SquadConfig,
  sprint: SprintData,
  issueTypeFilter?: (type: string) => boolean
): Promise<{ committed: number; added: number; completed: number }> {
  const isClosed = sprint.state === "closed";
  const end = isClosed ? sprint.completeDate || sprint.endDate : sprint.endDate;
  const windowStartMs = await resolveWindowStartMs(squad.boardId, sprint);
  const raw = await searchAll(
    `project = "${squad.project}" AND sprint = ${sprint.id} AND issuetype in ${STANDARD_TYPES} AND ${EXCLUDED}`,
    ["issuetype", "status", "created"]
  );
  const issues: BurndownIssue[] = [];
  for (const r of raw) {
    if (issueTypeFilter && !issueTypeFilter(r.fields.issuetype.name)) continue;
    const { transitions, sprintAddedAt } = await readHistory(r, sprint.id);
    issues.push({ key: r.key, issueType: r.fields.issuetype.name, status: r.fields.status.name, created: r.fields.created, transitions, sprintAddedAt });
  }
  const res = calculateSprintBurndown(issues, { id: sprint.id, name: sprint.name, startDate: sprint.startDate, endDate: end }, isClosed ? new Date(end) : new Date(), "cards", { windowStartMs });
  return { committed: res.committed, added: res.added, completed: res.completed };
}
/**
 * Lista do filtro "Colaborador": SÓ os integrantes apontados na capacidade da sprint escolhida (Central
 * Administrativa), por nome, com "Sem responsável" por último. Sprint sem configuração por integrante (formato
 * antigo): integrantes ativos vinculados à squad. Squad sem nenhum integrante vinculado: quem tem itens na sprint.
 */
async function capacityPeople(
  squad: SquadConfig,
  sprint: SprintData,
  fromItems: () => ExecPerson[]
): Promise<ExecPerson[]> {
  let members: ExecPerson[] = [];
  try {
    const state = sprint.state === "active" ? "active" : "closed";
    const cap = await resolveSprintCapacity(squad, { id: sprint.id, name: sprint.name, state, startDate: sprint.startDate, endDate: sprint.endDate }, { materialize: false });
    members = cap.members.map((m) => ({ accountId: m.accountId, name: m.name, avatarUrl: m.avatarUrl }));
    if (members.length === 0) {
      members = activeMembers(await getSquadTeam(squad.slug)).map((m) => ({ accountId: m.accountId, name: m.name, avatarUrl: m.avatarUrl }));
    }
  } catch (error) {
    console.error(`[burndown] Falha ao ler os integrantes da capacidade de ${squad.slug}/${sprint.id}:`, error);
  }
  if (members.length === 0) return fromItems();
  return [
    ...members.sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
    { accountId: UNASSIGNED_ID, name: "Sem responsável" },
  ];
}

/** Pessoas dos itens, por nome; "Sem responsável" por último. */
function listPeople(items: BurndownIssue[], assigneeOf: Map<string, ExecPerson | null>): ExecPerson[] {
  const byId = new Map<string, ExecPerson>();
  for (const i of items) {
    const p = assigneeOf.get(i.key) ?? null;
    const id = p?.accountId ?? UNASSIGNED_ID;
    if (!byId.has(id)) byId.set(id, p ?? { accountId: UNASSIGNED_ID, name: "Sem responsável" });
  }
  return [...byId.values()].sort((a, b) => {
    if ((a.accountId === UNASSIGNED_ID) !== (b.accountId === UNASSIGNED_ID)) return a.accountId === UNASSIGNED_ID ? 1 : -1;
    return a.name.localeCompare(b.name, "pt-BR");
  });
}

function personOf(accountId: string, assigneeOf: Map<string, ExecPerson | null>): ExecPerson {
  if (accountId === UNASSIGNED_ID) return { accountId: UNASSIGNED_ID, name: "Sem responsável" };
  for (const p of assigneeOf.values()) if (p?.accountId === accountId) return p;
  return { accountId, name: "Colaborador sem itens na sprint" };
}
