import { describe, it, expect } from "vitest";
import { buildReleaseAssessment, type AssessmentSprintInput } from "../../src/metrics/release-assessment";
import { calculateP85 } from "../../src/metrics/percentile";

const sp = (id: number, ctDays: number[], bugDays: number[] = [], subBugDays: number[] = []): AssessmentSprintInput => ({
  id,
  name: `Sprint ${id} - R3`,
  startDate: "2026-08-12",
  endDate: "2026-08-26",
  throughput: ctDays.length,
  cycleTimeP85: ctDays.length ? calculateP85(ctDays) : null,
  cycleTimeDays: ctDays,
  bugs: bugDays.length,
  subBugs: subBugDays.length,
  defectsP85: bugDays.length + subBugDays.length ? calculateP85([...bugDays, ...subBugDays]) : null,
  bugDays,
  subBugDays,
});

describe("apuração da release: P85 de tudo o que foi concluído", () => {
  it("Cycle Time = P85 de todos os cards da release juntos (não a mediana dos P85 das sprints)", () => {
    const sprints = [sp(1, [2, 4, 30]), sp(2, [5, 6]), sp(3, [10])];
    const a = buildReleaseAssessment(sprints);
    expect(a.throughput).toBe(6);
    expect(a.cycleTimeSample).toBe(6);
    expect(a.cycleTimeP85).toBe(calculateP85([2, 4, 30, 5, 6, 10]));
  });

  it("Bugs e Sub-bugs = totais; correção = P85 de todos os defeitos de cada tipo e dos dois juntos", () => {
    const a = buildReleaseAssessment([sp(1, [3], [14], [1]), sp(2, [3], [], [1, 2]), sp(3, [3], [1], [])]);
    expect([a.bugs, a.subBugs]).toEqual([2, 3]);
    expect(a.bugP85).toBe(calculateP85([14, 1]));
    expect(a.subBugP85).toBe(calculateP85([1, 1, 2]));
    expect(a.defectsP85).toBe(calculateP85([14, 1, 1, 2, 1]));
    expect(a.defectsSample).toBe(5);
  });

  it("release sem defeito: P85 de correção vazio", () => {
    const a = buildReleaseAssessment([sp(1, [3, 5])]);
    expect([a.bugs, a.subBugs, a.bugP85, a.subBugP85, a.defectsP85]).toEqual([0, 0, null, null, null]);
  });
});
