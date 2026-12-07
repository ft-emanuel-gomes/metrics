/**
 * Regra "full" das métricas da sprint (Vazão, Cycle Time e Eficiência de Fluxo), decidida em 01/12/2026:
 * contam SOMENTE os cards que estão na sprint no Jira (campo Sprint), com status atual Concluído e concluídos
 * dentro da janela da sprint: do fechamento da sprint anterior (sem limite de intervalo) até o encerramento
 * (sprint vigente: agora). Card que não fechou numa sprint e foi concluído na seguinte conta na seguinte (o Jira
 * o leva para ela). É a mesma base dos "Concluídos" do Burndown, então os dois sempre batem.
 *
 * Vale a partir das sprints INICIADAS em 01/12/2026 (horário de Brasília). Sprints anteriores (já encerradas)
 * mantêm a regra da época: concluídos no período, sem exigir que estejam na sprint.
 */

import { CYCLE_TIME_END_STATUSES } from "@/config/status-mapping";

/** Data (Brasília) a partir da qual a regra full vale, pelo início da sprint. */
export const SPRINT_SCOPED_RULE_FROM = "2026-12-01";
const CUTOFF_MS = Date.parse(`${SPRINT_SCOPED_RULE_FROM}T00:00:00-03:00`);

/** A sprint usa a regra full (só cards da sprint)? Decide pelo início da sprint no Jira. */
export function usesSprintScopedRule(sprintStartIso: string): boolean {
  const ms = new Date(sprintStartIso).getTime();
  return Number.isFinite(ms) && ms >= CUTOFF_MS;
}

const CANCELED_STATUSES = new Set(["Cancelado", "CANCELADO", "Rejeitado"]);

/**
 * Card cancelado POR ENGANO e depois movido de Cancelado direto para Concluído (regra de negócio, 02/12/2026):
 * o trabalho foi feito (subtasks concluídas), só o status foi para o lugar errado. A conclusão vale no momento em
 * que o card foi para Cancelado, e ele conta na ÚLTIMA sprint em que esteve (ver isReopenedFromCanceled e o
 * latestSprintId das issues). Assim o Cycle Time não estica até a correção de status.
 * Devolve as transições corrigidas (a ida para Cancelado vira a conclusão; a saída de Cancelado some).
 */
export function normalizeCanceledThenDone<T extends { timestamp: string; fromStatus: string; toStatus: string }>(
  transitions: T[]
): { transitions: T[]; reopenedFromCanceled: boolean } {
  let doneIdx = -1;
  for (let i = transitions.length - 1; i >= 0; i--) {
    if (CYCLE_TIME_END_STATUSES.has(transitions[i].toStatus)) { doneIdx = i; break; }
  }
  if (doneIdx < 0 || !CANCELED_STATUSES.has(transitions[doneIdx].fromStatus)) return { transitions, reopenedFromCanceled: false };
  let cancelIdx = -1;
  for (let i = doneIdx - 1; i >= 0; i--) {
    if (CANCELED_STATUSES.has(transitions[i].toStatus)) { cancelIdx = i; break; }
  }
  if (cancelIdx < 0) return { transitions, reopenedFromCanceled: false };
  const out = transitions.filter((_, i) => i !== doneIdx).map((t, i) => (i === cancelIdx ? { ...t, toStatus: transitions[doneIdx].toStatus } : t));
  return { transitions: out, reopenedFromCanceled: true };
}

/** Sprint mais recente (por início) do campo Sprint do Jira; undefined se não houver. */
export function latestSprintIdOf(sprints: { id: number; startDate?: string }[] | null | undefined): number | undefined {
  const list = (sprints ?? []).filter((s) => typeof s.id === "number");
  if (list.length === 0) return undefined;
  // Sem data (sprint futura ainda sem início) conta como a mais recente
  const ms = (s: { startDate?: string }) => (s.startDate ? new Date(s.startDate).getTime() : Number.POSITIVE_INFINITY);
  return [...list].sort((a, b) => ms(b) - ms(a) || b.id - a.id)[0].id;
}

/**
 * O card concluído conta NESTA sprint? Card comum: concluído dentro da janela. Card cancelado por engano e depois
 * concluído: conta só na última sprint em que esteve.
 */
export function countsInSprint(
  issue: { transitions: { timestamp: string; toStatus: string }[]; reopenedFromCanceled?: boolean; latestSprintId?: number },
  sprintId: number,
  windowStartMs: number,
  endMs: number
): boolean {
  if (issue.reopenedFromCanceled) return issue.latestSprintId === sprintId;
  return doneWithinWindow(issue.transitions, windowStartMs, endMs);
}

/** Última transição para um status de conclusão (ms); null se nunca concluiu. */
export function lastDoneAtMs(transitions: { timestamp: string; toStatus: string }[]): number | null {
  for (let i = transitions.length - 1; i >= 0; i--) {
    if (CYCLE_TIME_END_STATUSES.has(transitions[i].toStatus)) return new Date(transitions[i].timestamp).getTime();
  }
  return null;
}

/**
 * Início da janela da sprint = fechamento da sprint IMEDIATAMENTE anterior da squad (a de início mais recente antes
 * desta), sem limite de intervalo. Vale mesmo se ela foi fechada segundos DEPOIS do início desta (o time inicia a
 * nova antes de fechar a anterior): o concluído até o fechamento é da anterior, assim nenhum card conta nas duas.
 * Sem sprint anterior encerrada: o próprio início.
 */
export function windowStartFromCloses(startMs: number, others: { startDate: string; completeDate?: string }[]): number {
  const prev = others
    .filter((s) => s.completeDate && new Date(s.startDate).getTime() < startMs)
    .sort((a, b) => new Date(b.startDate).getTime() - new Date(a.startDate).getTime())[0];
  const close = prev ? new Date(prev.completeDate as string).getTime() : NaN;
  return Number.isFinite(close) ? close : startMs;
}

/**
 * Correção do histórico (sprints anteriores à regra full): cada card conta numa sprint só, a da sua ÚLTIMA
 * conclusão. Une a base da época com os cards da sprint e mantém só os concluídos dentro da janela.
 * Tira duplicatas (dia de virada, card reaberto) e leva para a sprint seguinte o concluído entre o fechamento
 * e a abertura dela (só se estiver nela no Jira). Card numa sprint só e concluído dentro dela não muda.
 */
export function correctHistoricalCompleted<
  T extends { key: string; transitions: { timestamp: string; toStatus: string }[]; reopenedFromCanceled?: boolean }
>(legacy: T[], inSprint: T[], windowStartMs: number, endMs: number): T[] {
  // `inSprint` já vem filtrado pela regra (countsInSprint). Da base da época só entra o card comum concluído na
  // janela; o cancelado por engano só conta pela regra da última sprint (vem de inSprint).
  const byKey = new Map<string, T>();
  for (const i of inSprint) byKey.set(i.key, i);
  for (const i of legacy) {
    if (byKey.has(i.key) || i.reopenedFromCanceled) continue;
    if (doneWithinWindow(i.transitions, windowStartMs, endMs)) byKey.set(i.key, i);
  }
  return [...byKey.values()];
}

/**
 * Design concluído FORA de sprint (regra de 07/12/2026): Design não é planejado em sprint, então conta pelo período,
 * mesmo na regra full. Entra o Design que NÃO está entre os cards da sprint e foi concluído dentro da janela.
 */
export function pickDesignOutsideSprint<T extends { key: string; issueType: string; transitions: { timestamp: string; toStatus: string }[] }>(
  candidates: T[],
  inSprintKeys: Set<string>,
  windowStartMs: number,
  endMs: number
): T[] {
  return candidates.filter((i) => i.issueType === "Design" && !inSprintKeys.has(i.key) && doneWithinWindow(i.transitions, windowStartMs, endMs));
}

/** Concluído dentro da janela da sprint [início da janela, encerramento]. */
export function doneWithinWindow(transitions: { timestamp: string; toStatus: string }[], windowStartMs: number, endMs: number): boolean {
  const d = lastDoneAtMs(transitions);
  return d !== null && d >= windowStartMs && d <= endMs;
}
