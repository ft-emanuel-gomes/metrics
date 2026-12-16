/**
 * Capacidade do time por integrante (funções puras).
 *
 * Regras de negócio:
 * - Capacidade = Σ (horas por dia do integrante × % de atuação do integrante) × dias úteis da sprint.
 *   Ex.: 5 integrantes a 100% e 1 a 50%, 6h/dia, 10 dias úteis → 5,5 × 6 × 10 = 330h.
 * - 0% = ausência na sprint (férias, afastamento): o integrante segue listado, mas não soma.
 * - Pessoas (headcount) = integrantes com % maior que 0; pessoas-equivalentes (fte) = Σ % / 100.
 * - Horas por dia: UM valor global para todas as squads (Central Administrativa → Configurações gerais, com data de
 *   vigência; regra de 16/12/2026). Não há mais valor da squad nem ajuste por integrante. Sprints concluídas mantêm o
 *   valor gravado na época.
 * - Atuação: função de cada integrante na sprint (Quality Assurance, Engineering Frontend, Mobile ou Backend). É herdada
 *   pela sprint seguinte, como o %. O resumo da composição soma pessoas, pessoas-equivalentes e horas por função.
 * - A herança para a próxima sprint copia SÓ a configuração (integrantes, % e horas). Nunca usa horas
 *   alocadas, logadas nem a ocupação: quem tinha 60h de capacidade e alocou 30h herda os 60h.
 */

/** Passos aceitos na tela e na API. */
export const ALLOCATION_STEP = 5;
export const HOURS_STEP = 0.5;
export const MIN_HOURS_PER_DAY = 1;
export const MAX_HOURS_PER_DAY = 12;
/** Horas por dia usadas até esta feature (sprints concluídas no formato antigo ficam com este valor). */
export const LEGACY_HOURS_PER_DAY = 6;

/** Configuração de um integrante numa sprint. */
export interface SprintMemberCapacity {
  accountId: string;
  /** 0..100, passo de 5 */
  allocationPct: number;
  /** Valor efetivo gravado (congela o histórico) */
  hoursPerDay: number;
  /** Legado: ajuste por integrante que existia antes de 16/12/2026. Sempre false nas configurações novas. */
  hoursOverride: boolean;
  /** Função do integrante na sprint; ausente = não definida */
  role?: ActingRole;
}

/** Atuação (função) do integrante na squad */
export const ACTING_ROLES = ["qa", "frontend", "mobile", "backend"] as const;
export type ActingRole = (typeof ACTING_ROLES)[number];
export const ROLE_LABEL: Record<ActingRole, string> = {
  qa: "Quality Assurance",
  frontend: "Engineering Frontend",
  mobile: "Engineering Mobile",
  backend: "Engineering Backend",
};
export const ROLE_UNDEFINED_LABEL = "Não definida";

/** Valida a atuação (null/vazio = não definida). Lança erro com mensagem para a API. */
export function validateActingRole(value: unknown): ActingRole | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  if (typeof value === "string" && (ACTING_ROLES as readonly string[]).includes(value)) return value as ActingRole;
  throw new Error("Atuação inválida: use Quality Assurance, Engineering Frontend, Engineering Mobile ou Engineering Backend.");
}

export interface RoleComposition {
  role: ActingRole | null;
  label: string;
  /** Integrantes com % > 0 */
  people: number;
  /** Pessoas-equivalentes: Σ % / 100 */
  fte: number;
  /** Horas de capacidade da função na sprint */
  capacityHours: number;
}

/**
 * Composição da squad por atuação: pessoas, pessoas-equivalentes e horas de cada função. As quatro funções aparecem
 * sempre (zeradas quando ninguém atua nelas); "Não definida" só quando há alguém sem função. A soma das horas bate
 * com a capacidade da sprint.
 */
export function summarizeComposition(members: SprintMemberCapacity[], businessDays: number): RoleComposition[] {
  const days = Math.max(0, businessDays);
  const acc = new Map<ActingRole | null, { people: number; fte: number; perDay: number }>();
  for (const r of [...ACTING_ROLES, null] as (ActingRole | null)[]) acc.set(r, { people: 0, fte: 0, perDay: 0 });
  for (const m of members) {
    const pct = clampPct(m.allocationPct) / 100;
    if (pct <= 0) continue;
    const a = acc.get(m.role ?? null)!;
    a.people += 1;
    a.fte += pct;
    a.perDay += m.hoursPerDay * pct;
  }
  return ([...ACTING_ROLES, null] as (ActingRole | null)[])
    .map((role) => {
      const a = acc.get(role)!;
      return {
        role,
        label: role ? ROLE_LABEL[role] : ROLE_UNDEFINED_LABEL,
        people: a.people,
        fte: Math.round(a.fte * 100) / 100,
        capacityHours: round1(a.perDay * days),
      };
    })
    .filter((r) => r.role !== null || r.people > 0);
}

export interface CapacityTotals {
  capacityHours: number;
  /** Integrantes com % > 0 */
  headcount: number;
  /** Pessoas-equivalentes: Σ % / 100 */
  fte: number;
  /** Σ (horas por dia × %): horas do time por dia útil */
  hoursPerDayTotal: number;
  businessDays: number;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Soma a capacidade da sprint a partir da configuração de cada integrante. */
export function computeCapacity(members: SprintMemberCapacity[], businessDays: number): CapacityTotals {
  const days = Math.max(0, businessDays);
  let perDay = 0;
  let fte = 0;
  let headcount = 0;
  for (const m of members) {
    const pct = clampPct(m.allocationPct) / 100;
    if (pct <= 0) continue;
    headcount += 1;
    fte += pct;
    perDay += m.hoursPerDay * pct;
  }
  return {
    capacityHours: round1(perDay * days),
    headcount,
    fte: round1(fte * 100) / 100,
    hoursPerDayTotal: round1(perDay),
    businessDays: days,
  };
}

/** Capacidade no formato antigo (pessoas × horas por dia × dias). */
export function computeLegacyCapacity(teamSize: number, hoursPerDay: number, businessDays: number): CapacityTotals {
  return {
    capacityHours: round1(teamSize * hoursPerDay * businessDays),
    headcount: teamSize,
    fte: teamSize,
    hoursPerDayTotal: round1(teamSize * hoursPerDay),
    businessDays,
  };
}

/** Horas por dia efetivas: o valor global (não há mais valor da squad). */
export function effectiveHoursPerDay(defaults: { global: number }): number {
  return defaults.global;
}

/**
 * Configuração herdada para a próxima sprint (ou padrão, sem sprint anterior).
 * - Integrante que continua na squad: mantém o % e a atuação (função); as horas são sempre o valor global atual.
 * - Integrante novo: 100%, horas globais e sem atuação definida.
 * - Integrante desvinculado: sai.
 * Recebe só configuração; não há parâmetro para horas alocadas ou logadas (regra de negócio).
 */
export function inheritSprintCapacity(
  previous: SprintMemberCapacity[] | null,
  currentMemberIds: string[],
  defaultHoursPerDay: number
): SprintMemberCapacity[] {
  const prev = new Map((previous ?? []).map((m) => [m.accountId, m]));
  return currentMemberIds.map((accountId) => {
    const p = prev.get(accountId);
    if (!p) return { accountId, allocationPct: 100, hoursPerDay: defaultHoursPerDay, hoursOverride: false };
    return {
      accountId,
      allocationPct: clampPct(p.allocationPct),
      hoursPerDay: defaultHoursPerDay,
      hoursOverride: false,
      ...(p.role ? { role: p.role } : {}),
    };
  });
}

/**
 * Reaplica os padrões numa configuração já existente de sprint editável (integrantes ou horas padrão mudaram).
 * Mantém o % e a atuação (função) de quem continua; atualiza as horas para o valor global; inclui novos a 100% e tira desvinculados.
 */
export function refreshSprintCapacity(
  current: SprintMemberCapacity[],
  currentMemberIds: string[],
  defaultHoursPerDay: number
): SprintMemberCapacity[] {
  return inheritSprintCapacity(current, currentMemberIds, defaultHoursPerDay);
}

/** Valida e normaliza o % de atuação (0..100, passo de 5). Lança erro com mensagem para a API. */
export function validateAllocationPct(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 100 || Math.abs(n / ALLOCATION_STEP - Math.round(n / ALLOCATION_STEP)) > 1e-9) {
    throw new Error("O % de atuação deve ser de 0 a 100, em passos de 5.");
  }
  return Math.round(n);
}

/** Valida as horas por dia (1 a 12, passo de 0,5). */
export function validateHoursPerDay(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < MIN_HOURS_PER_DAY || n > MAX_HOURS_PER_DAY || Math.abs(n / HOURS_STEP - Math.round(n / HOURS_STEP)) > 1e-9) {
    throw new Error("As horas por dia devem ser de 1 a 12, em passos de 0,5.");
  }
  return n;
}

function clampPct(v: number): number {
  return Math.min(100, Math.max(0, Number(v) || 0));
}
