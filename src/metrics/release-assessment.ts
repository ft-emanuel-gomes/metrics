/**
 * Apuração da release (regra de negócio de 07/12/2026): consolida as sprints CONCLUÍDAS da squad dentro de uma
 * release encerrada numa visão só.
 * - Cycle Time da release = MEDIANA dos P85 das sprints (o P85 de cada sprint é o mesmo da Visão Geral).
 * - Correção de defeitos = MEDIANA dos P85 de correção por sprint (Bug, Sub-bug e os dois juntos), mesma regra do
 *   Cycle Time de correção da Visão Geral. Sprint sem defeito medido conta como 0 dia na mediana (regra de 07/12/2026).
 * - Volumes (Vazão, Bugs, Sub-bugs) = soma das sprints (cada card/defeito já conta numa sprint só).
 * - Mediana com quantidade par = média dos dois do meio, arredondada para CIMA (mesmo critério do P85).
 */

export function medianRoundUp(values: (number | null | undefined)[]): number | null {
  const v = values.filter((x): x is number => typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length === 0) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : Math.ceil((v[mid - 1] + v[mid]) / 2);
}

export interface AssessmentSprintInput {
  id: number;
  name: string;
  startDate: string;
  endDate: string;
  /** Vazão (cards concluídos) */
  throughput: number;
  /** P85 do Cycle Time da sprint (null = sem card medido) */
  cycleTimeP85: number | null;
  bugs: number;
  subBugs: number;
  bugP85: number | null;
  subBugP85: number | null;
  defectsP85: number | null;
}

export interface ReleaseAssessment {
  sprints: AssessmentSprintInput[];
  throughput: number;
  cycleTimeMedian: number | null;
  bugs: number;
  subBugs: number;
  bugMedian: number | null;
  subBugMedian: number | null;
  defectsMedian: number | null;
}

export function buildReleaseAssessment(sprints: AssessmentSprintInput[]): ReleaseAssessment {
  const sum = (k: "throughput" | "bugs" | "subBugs") => sprints.reduce((a, s) => a + s[k], 0);
  return {
    sprints,
    throughput: sum("throughput"),
    cycleTimeMedian: medianRoundUp(sprints.map((s) => s.cycleTimeP85)),
    bugs: sum("bugs"),
    subBugs: sum("subBugs"),
    // Sprint sem defeito medido = 0 na mediana de correção
    bugMedian: medianRoundUp(sprints.map((s) => s.bugP85 ?? 0)),
    subBugMedian: medianRoundUp(sprints.map((s) => s.subBugP85 ?? 0)),
    defectsMedian: medianRoundUp(sprints.map((s) => s.defectsP85 ?? 0)),
  };
}
