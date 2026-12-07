import { describe, it, expect } from "vitest";
import { buildReleaseAssessment, medianRoundUp, type AssessmentSprintInput } from "../../src/metrics/release-assessment";

const sp = (id: number, ct: number | null, tp: number, bugs = 0, subBugs = 0, bugP85: number | null = null, subBugP85: number | null = null, defectsP85: number | null = null): AssessmentSprintInput => ({
  id, name: `Sprint ${id} - R3`, startDate: "2026-08-12", endDate: "2026-08-26", throughput: tp, cycleTimeP85: ct, bugs, subBugs, bugP85, subBugP85, defectsP85,
});

describe("mediana (arredonda para cima)", () => {
  it("ímpar = valor do meio; par = média dos dois do meio para cima; ignora vazios", () => {
    expect(medianRoundUp([20, 15, 40])).toBe(20);
    expect(medianRoundUp([15, 20, 23, 40])).toBe(22); // (20 + 23) / 2 = 21,5 → 22
    expect(medianRoundUp([null, 12, undefined])).toBe(12);
    expect(medianRoundUp([])).toBeNull();
  });
});

describe("apuração da release", () => {
  it("6 sprints: mediana dos P85 de Cycle Time, volumes somados, mediana dos P85 de correção", () => {
    const a = buildReleaseAssessment([
      sp(1, 15, 10, 1, 2, 3, 2, 3),
      sp(2, 20, 12, 0, 1, null, 1, 1),
      sp(3, 18, 8, 2, 0, 5, null, 5),
      sp(4, 25, 15, 0, 0),
      sp(5, 30, 9, 1, 3, 2, 4, 4),
      sp(6, 22, 11, 0, 2, null, 6, 6),
    ]);
    expect(a.throughput).toBe(65);
    expect(a.cycleTimeMedian).toBe(21); // 15,18,20,22,25,30 → (20+22)/2 = 21
    expect([a.bugs, a.subBugs]).toEqual([4, 8]);
    // Sprint sem defeito medido conta como 0
    expect(a.bugMedian).toBe(1); // 0,0,0,2,3,5 → (0+2)/2 = 1
    expect(a.subBugMedian).toBe(2); // 0,0,1,2,4,6 → (1+2)/2 = 1,5 → 2
    expect(a.defectsMedian).toBe(4); // 0,1,3,4,5,6 → (3+4)/2 = 3,5 → 4
  });
});
