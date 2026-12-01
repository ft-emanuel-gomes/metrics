import type { StatusTransition } from "@/services/jira-changelog";
import { CYCLE_TIME_END_STATUSES } from "@/config/status-mapping";

/**
 * Burndown da sprint vigente (quantidade de CARDS).
 * Regras de negócio:
 * - Comprometido = cards que já estavam na sprint no início dela.
 * - Adicionado = cards que entraram na sprint depois do início (a linha sobe).
 * - Concluído = status atual Concluído; a data é a ÚLTIMA transição para Concluído (nunca resolutiondate).
 * - Restante(t) = cards no escopo até t que ainda não tinham sido concluídos em t.
 * - Linha ideal: do comprometido no início até zero no fim da sprint (linear, dias corridos).
 */

const DAY_MS = 86_400_000;
/** Brasília (sem horário de verão desde 2019). */
const BR_OFFSET_H = 3;

export interface BurndownIssue {
  key: string;
  issueType: string;
  /** Status ATUAL */
  status: string;
  created: string;
  transitions: StatusTransition[];
  /** Peso do item: 1 por card (padrão) ou horas do Original Estimate (burndown de subtasks). */
  weight?: number;
  /** Quando entrou na sprint vigente (changelog do campo Sprint). Ausente = nasceu nela. */
  sprintAddedAt?: string;
  /** Subtask: quando o card pai foi concluído (ISO 8601). Ausente = pai aberto ou desconhecido. */
  parentDoneAt?: string;
}

export interface BurndownSprintInfo {
  id: number;
  name: string;
  startDate: string;
  endDate: string;
}

export interface BurndownRow {
  /** Dias desde o início da sprint (fracionário). */
  x: number;
  /** Instante (ISO 8601). */
  at: string;
  ideal: number;
  /** null depois de "agora". */
  remaining: number | null;
}

export interface SprintBurndownResult {
  sprint: BurndownSprintInfo;
  /** cards = standard issues (quantidade); hours = subtasks (Original Estimate em horas) */
  unit: "cards" | "hours";
  /** Subtasks da sprint sem Original Estimate (só no modo horas) */
  unestimated?: string[];
  asOf: string;
  /** Duração da sprint em dias (x do último ponto da linha ideal). */
  totalDays: number;
  committed: number;
  added: number;
  completed: number;
  /** Já concluído antes da janela da sprint (trabalho da sprint anterior): fora do Comprometido e dos Concluídos. */
  priorWork?: number;
  remaining: number;
  /** Restante ideal em "agora". */
  idealNow: number;
  rows: BurndownRow[];
  /** Marcos de meia-noite (x e rótulo dd) para o eixo. */
  dayTicks: { x: number; label: string }[];
}

/** Momento em que o item foi concluído (última transição para Concluído); null se não está concluído. */
export function doneAt(issue: BurndownIssue): number | null {
  if (!CYCLE_TIME_END_STATUSES.has(issue.status)) return null; // revertido/aberto
  let own = new Date(issue.sprintAddedAt || issue.created).getTime();
  for (let i = issue.transitions.length - 1; i >= 0; i--) {
    if (CYCLE_TIME_END_STATUSES.has(issue.transitions[i].toStatus)) {
      own = new Date(issue.transitions[i].timestamp).getTime();
      break;
    }
  }
  // Subtask concluída sob um card já concluído: o trabalho acabou quando o card foi entregue,
  // mesmo que a subtask só tenha sido fechada no Jira depois (coesão com o Burndown de cards)
  return issue.parentDoneAt ? Math.min(own, new Date(issue.parentDoneAt).getTime()) : own;
}

function scopeAt(issue: BurndownIssue): number {
  return new Date(issue.sprintAddedAt || issue.created).getTime();
}

/** Meia-noite (Brasília) do dia seguinte a `ms`, k dias à frente. */
function brMidnight(startMs: number, k: number): number {
  const local = new Date(startMs - BR_OFFSET_H * 3_600_000);
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + k, BR_OFFSET_H, 0, 0, 0);
}

function fmtDay(ms: number): string {
  const d = new Date(ms - BR_OFFSET_H * 3_600_000);
  return String(d.getUTCDate()).padStart(2, "0");
}

export interface BurndownOptions {
  /**
   * Início da janela de apuração da sprint (fechamento da sprint anterior, limitado a 72h antes do start).
   * Regra de negócio: o que foi concluído ANTES da janela é trabalho da sprint anterior que apenas segue
   * vinculado ao card (ex.: subtasks já feitas de um card que passou de sprint). Não entra em Comprometido
   * nem em Concluídos. O que foi concluído ENTRE a janela e o start (time conclui após fechar a anterior e
   * antes de iniciar a nova) pertence à nova sprint: entra no Comprometido e é queimado no início.
   * Ausente = comportamento antigo (nada é excluído).
   */
  windowStartMs?: number;
  /**
   * Modo horas: função que devolve o comprometido e o concluído (horas) no instante `t`, com a MESMA regra do
   * Resumo executivo e da Capacidade (sprintAllocationHours). Quando informada, substitui a soma por peso dos itens.
   * `t = Infinity` devolve o escopo total (comprometido + adicionados).
   */
  allocationAt?: (t: number) => { total: number; done: number };
}

export function calculateSprintBurndown(
  issues: BurndownIssue[],
  sprint: BurndownSprintInfo,
  now: Date = new Date(),
  unit: "cards" | "hours" = "cards",
  options: BurndownOptions = {}
): SprintBurndownResult {
  const startMs = new Date(sprint.startDate).getTime();
  const endMs = new Date(sprint.endDate).getTime();

  // Trabalho já concluído antes da janela da sprint: fica fora (é da sprint anterior)
  // Pode passar do início quando a anterior foi fechada depois de esta iniciar: o concluído até lá é da anterior
  const windowStartMs = options.windowStartMs;
  const all = issues;
  const isPrior = (i: BurndownIssue) => {
    const d = doneAt(i);
    return windowStartMs !== undefined && d !== null && d < windowStartMs;
  };
  issues = all.filter((i) => !isPrior(i));
  // Concluído na lacuna (janela até o start): conta na nova sprint, queimando logo após o início
  const doneMs = (i: BurndownIssue): number | null => {
    const d = doneAt(i);
    return d !== null && windowStartMs !== undefined && d <= startMs ? startMs + 1 : d;
  };
  // Mínimo = logo após o início: sprint iniciada no Jira com data de início no futuro já mostra como concluído o que
  // foi entregue entre o fechamento da anterior e o início (mesma conta da Vazão da sprint vigente)
  const nowMs = Math.min(Math.max(now.getTime(), startMs + 1), endMs + DAY_MS * 365);
  const totalDays = Math.max((endMs - startMs) / DAY_MS, 1);

  // Soma de pesos: 1 por card, ou horas estimadas por subtask (arredondado em 0,1)
  const w = (i: BurndownIssue) => (i.weight === undefined ? 1 : i.weight);
  const sum = (list: BurndownIssue[]) => Math.round(list.reduce((a, i) => a + w(i), 0) * 10) / 10;
  const round1 = (v: number) => Math.round(v * 10) / 10;
  const alloc = options.allocationAt;
  const remainingAt = alloc
    ? (t: number) => { const a = alloc(t); return round1(Math.max(0, a.total - a.done)); }
    : (t: number) => sum(issues.filter((i) => scopeAt(i) <= t && !(doneMs(i) !== null && (doneMs(i) as number) <= t)));

  const committed = alloc ? round1(alloc(startMs).total) : sum(issues.filter((i) => scopeAt(i) <= startMs));
  const added = alloc ? round1(Math.max(0, alloc(Infinity).total - alloc(startMs).total)) : sum(issues.filter((i) => scopeAt(i) > startMs));
  const completed = alloc ? round1(alloc(nowMs).done) : sum(issues.filter((i) => doneMs(i) !== null));
  const priorWork = alloc ? 0 : sum(all.filter(isPrior));
  // Sprint encerrada (now = encerramento): o que foi concluído DEPOIS (card que passou para a próxima sprint e
  // foi entregue lá) não conta como concluído nela; fica como restante (transbordo)
  const completedAt = alloc ? completed : sum(issues.filter((i) => doneMs(i) !== null && (doneMs(i) as number) <= nowMs));
  const remainingNow = remainingAt(nowMs);
  const ideal = (x: number) => Math.max(committed * (1 - x / totalDays), 0);
  const xOf = (t: number) => (t - startMs) / DAY_MS;

  // Instantes amostrados: início, cada meia-noite até agora, agora
  const instants: number[] = [startMs];
  for (let k = 1; brMidnight(startMs, k) < Math.min(nowMs, endMs); k++) {
    const m = brMidnight(startMs, k);
    if (m > startMs) instants.push(m);
  }
  const lastReal = Math.min(nowMs, endMs);
  if (lastReal > instants[instants.length - 1]) instants.push(lastReal);

  const rows: BurndownRow[] = instants.map((t) => ({
    x: Math.round(xOf(t) * 1000) / 1000,
    at: new Date(t).toISOString(),
    ideal: Math.round(ideal(xOf(t)) * 100) / 100,
    remaining: remainingAt(t),
  }));
  // Ponto final da linha ideal (fim da sprint)
  if (endMs > instants[instants.length - 1]) {
    rows.push({ x: Math.round(totalDays * 1000) / 1000, at: new Date(endMs).toISOString(), ideal: 0, remaining: null });
  }

  const dayTicks: { x: number; label: string }[] = [];
  for (let k = 1; brMidnight(startMs, k) < endMs; k++) {
    const m = brMidnight(startMs, k);
    if (m > startMs) dayTicks.push({ x: Math.round(xOf(m) * 1000) / 1000, label: fmtDay(m) });
  }

  return {
    sprint,
    unit,
    asOf: now.toISOString(),
    totalDays: Math.round(totalDays * 1000) / 1000,
    committed,
    added,
    completed: completedAt,
    priorWork,
    remaining: remainingNow,
    idealNow: Math.round(ideal(xOf(Math.min(nowMs, endMs))) * 10) / 10,
    rows,
    dayTicks,
  };
}
