/**
 * Logs de acesso da Central Administrativa (regra de 15/12/2026). Funções puras (servidor e tela).
 * - Registra só login (com sucesso ou negado, com o motivo) e logout. Não registra abertura de telas.
 * - Dados pessoais: SOMENTE nome, e-mail e accountId da conta Atlassian (sem IP nem aparelho).
 * - Retenção de 90 dias corridos: o que passa disso é apagado.
 * - A lista de Usuários é montada a partir dos acessos guardados (últimos 90 dias).
 */

export const ACCESS_RETENTION_DAYS = 90;
const DAY_MS = 86_400_000;

export type AccessEventType = "login" | "login_negado" | "logout";
export type AccessLevel = "administrador" | "squad" | "apuracao";

export interface AccessEvent {
  /** ISO 8601 */
  at: string;
  type: AccessEventType;
  accountId: string;
  name: string;
  email: string;
  /** Login: pela Atlassian ou retomada do aparelho ("lembrar de mim") */
  method?: "atlassian" | "aparelho";
  /** Login negado: código do motivo (ver REASON_LABEL) */
  reason?: string;
  /** Login com sucesso: nível de acesso e quantas squads a pessoa vê */
  level?: AccessLevel;
  squads?: number;
}

export const REASON_LABEL: Record<string, string> = {
  no_permissions: "Sem permissão em nenhum projeto do Jira",
  no_squads: "Sem squad e fora da lista de Acesso à Apuração",
  USER_NOT_FOUND: "Usuário não encontrado no Jira",
  NO_PERMISSIONS: "Sem permissão em nenhum projeto do Jira",
};

export const TYPE_LABEL: Record<AccessEventType, string> = { login: "Login", login_negado: "Login negado", logout: "Logout" };
export const LEVEL_LABEL: Record<AccessLevel, string> = { administrador: "Administrador", squad: "Squad", apuracao: "Só Apuração" };

export function levelOf(user: { isAdmin: boolean; allowedSquads: string[] }): AccessLevel {
  if (user.isAdmin) return "administrador";
  return user.allowedSquads.length > 0 ? "squad" : "apuracao";
}

/** Arquivo do mês ("AAAA-MM", fuso de Brasília) */
export function monthKey(iso: string): string {
  return new Date(new Date(iso).getTime() - 3 * 3_600_000).toISOString().slice(0, 7);
}

/** Meses que cobrem a janela de retenção (do mais recente para o mais antigo) */
export function retentionMonths(now: Date = new Date()): string[] {
  const out = new Set<string>();
  for (let d = 0; d <= ACCESS_RETENTION_DAYS; d += 7) out.add(monthKey(new Date(now.getTime() - d * DAY_MS).toISOString()));
  out.add(monthKey(new Date(now.getTime() - ACCESS_RETENTION_DAYS * DAY_MS).toISOString()));
  return [...out].sort().reverse();
}

/** Meses já fora da retenção que ainda podem ter arquivo (até 6 meses atrás), para apagar */
export function expiredMonths(now: Date = new Date()): string[] {
  const keep = new Set(retentionMonths(now));
  const out: string[] = [];
  for (let d = ACCESS_RETENTION_DAYS; d <= 200; d += 15) {
    const m = monthKey(new Date(now.getTime() - d * DAY_MS).toISOString());
    if (!keep.has(m) && !out.includes(m)) out.push(m);
  }
  return out;
}

/** Mantém só os eventos dos últimos 90 dias */
export function pruneEvents(events: AccessEvent[], now: Date = new Date()): AccessEvent[] {
  const min = now.getTime() - ACCESS_RETENTION_DAYS * DAY_MS;
  return events.filter((e) => new Date(e.at).getTime() >= min);
}

export interface AccessUserRow {
  accountId: string;
  name: string;
  email: string;
  /** Primeiro e último login com sucesso dentro da retenção */
  firstAt: string | null;
  lastAt: string | null;
  lastLogoutAt: string | null;
  /** Último evento de qualquer tipo (login, negado ou logout) */
  lastSeenAt: string;
  logins30d: number;
  logins90d: number;
  denied90d: number;
  /** Nível e squads do último login com sucesso */
  level: AccessLevel | null;
  squads: number | null;
}

/** Usuários a partir dos acessos guardados; nome e e-mail = os do evento mais recente. Ordem: último acesso primeiro. */
export function summarizeUsers(events: AccessEvent[], now: Date = new Date()): AccessUserRow[] {
  const min30 = now.getTime() - 30 * DAY_MS;
  const rows = new Map<string, AccessUserRow>();
  const sorted = [...pruneEvents(events, now)].sort((a, b) => a.at.localeCompare(b.at));
  for (const e of sorted) {
    if (!e.accountId) continue;
    const r =
      rows.get(e.accountId) ??
      { accountId: e.accountId, name: e.name, email: e.email, firstAt: null, lastAt: null, lastLogoutAt: null, lastSeenAt: e.at, logins30d: 0, logins90d: 0, denied90d: 0, level: null, squads: null };
    if (e.name) r.name = e.name;
    if (e.email) r.email = e.email;
    r.lastSeenAt = e.at;
    if (e.type === "login") {
      r.firstAt ??= e.at;
      r.lastAt = e.at;
      r.logins90d += 1;
      if (new Date(e.at).getTime() >= min30) r.logins30d += 1;
      r.level = e.level ?? r.level;
      r.squads = e.squads ?? r.squads;
    } else if (e.type === "logout") r.lastLogoutAt = e.at;
    else r.denied90d += 1;
    rows.set(e.accountId, r);
  }
  return [...rows.values()].sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
}

/** CSV (separador ";", padrão do Excel em pt-BR) */
export function toCsv(header: string[], rows: (string | number | null | undefined)[][]): string {
  const cell = (v: string | number | null | undefined) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [header, ...rows].map((r) => r.map(cell).join(";")).join("\n");
}
