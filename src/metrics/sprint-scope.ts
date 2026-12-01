/**
 * Regra "full" das métricas da sprint (Vazão, Cycle Time e Eficiência de Fluxo), decidida em 01/12/2026:
 * contam SOMENTE os cards que estão na sprint no Jira (campo Sprint), com status atual Concluído e concluídos
 * dentro da janela da sprint: do fechamento da sprint anterior (até 72h antes do início) até o encerramento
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

/** Concluído dentro da janela da sprint [início da janela, encerramento]. */
export function doneWithinWindow(transitions: { timestamp: string; toStatus: string }[], windowStartMs: number, endMs: number): boolean {
  const d = lastDoneAtMs(transitions);
  return d !== null && d >= windowStartMs && d <= endMs;
}
