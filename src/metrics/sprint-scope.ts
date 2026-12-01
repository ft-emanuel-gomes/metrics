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
export function correctHistoricalCompleted<T extends { key: string; transitions: { timestamp: string; toStatus: string }[] }>(
  legacy: T[],
  inSprint: T[],
  windowStartMs: number,
  endMs: number
): T[] {
  const byKey = new Map<string, T>();
  for (const i of [...legacy, ...inSprint]) if (!byKey.has(i.key)) byKey.set(i.key, i);
  return [...byKey.values()].filter((i) => doneWithinWindow(i.transitions, windowStartMs, endMs));
}

/** Concluído dentro da janela da sprint [início da janela, encerramento]. */
export function doneWithinWindow(transitions: { timestamp: string; toStatus: string }[], windowStartMs: number, endMs: number): boolean {
  const d = lastDoneAtMs(transitions);
  return d !== null && d >= windowStartMs && d <= endMs;
}
