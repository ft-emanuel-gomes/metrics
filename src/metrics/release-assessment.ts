/**
 * Apuração da release (regra de negócio de 07/12/2026): consolida as sprints CONCLUÍDAS da squad dentro de uma
 * release encerrada numa visão só.
 * - Cycle Time da release = P85 de TODOS os cards concluídos nas sprints da release, juntos (PERCENTILE.INC +
 *   CEILING, mesma regra do P85 da Visão Geral). Não é a mediana dos P85 das sprints.
 * - Bugs e Sub-bugs = total de itens concluídos nas sprints (cada um já conta numa sprint só).
 * - Correção = P85 do Cycle Time de correção de TODOS os Bugs, de TODOS os Sub-bugs e dos dois juntos, na release
 *   (mesma regra do Cycle Time de correção da Visão Geral).
 * - Vazão = soma das sprints. Os P85 de cada sprint continuam na tabela, para transparência.
 */
import { calculateP85 } from "./percentile";

export interface AssessmentSprintInput {
  id: number;
  name: string;
  startDate: string;
  endDate: string;
  /** Vazão (cards concluídos) */
  throughput: number;
  /** P85 do Cycle Time da sprint (null = sem card medido) */
  cycleTimeP85: number | null;
  /** Cycle Time (dias) de cada card medido da sprint */
  cycleTimeDays: number[];
  bugs: number;
  subBugs: number;
  /** P85 de correção da sprint (Bugs e Sub-bugs juntos) */
  defectsP85: number | null;
  /** Tempo de correção (dias) de cada Bug e Sub-bug medido da sprint */
  bugDays: number[];
  subBugDays: number[];
}

export interface ReleaseAssessment {
  sprints: AssessmentSprintInput[];
  throughput: number;
  /** P85 do Cycle Time de todos os cards concluídos da release */
  cycleTimeP85: number | null;
  /** Cards com Cycle Time medido (base do P85) */
  cycleTimeSample: number;
  bugs: number;
  subBugs: number;
  bugP85: number | null;
  subBugP85: number | null;
  defectsP85: number | null;
  /** Defeitos com tempo de correção medido */
  defectsSample: number;
}

export function buildReleaseAssessment(sprints: AssessmentSprintInput[]): ReleaseAssessment {
  const sum = (k: "throughput" | "bugs" | "subBugs") => sprints.reduce((a, s) => a + s[k], 0);
  const ct = sprints.flatMap((s) => s.cycleTimeDays);
  const bug = sprints.flatMap((s) => s.bugDays);
  const sub = sprints.flatMap((s) => s.subBugDays);
  return {
    sprints,
    throughput: sum("throughput"),
    cycleTimeP85: ct.length > 0 ? calculateP85(ct) : null,
    cycleTimeSample: ct.length,
    bugs: sum("bugs"),
    subBugs: sum("subBugs"),
    bugP85: bug.length > 0 ? calculateP85(bug) : null,
    subBugP85: sub.length > 0 ? calculateP85(sub) : null,
    defectsP85: bug.length + sub.length > 0 ? calculateP85([...bug, ...sub]) : null,
    defectsSample: bug.length + sub.length,
  };
}
