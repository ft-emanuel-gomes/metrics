import { describe, it, expect } from "vitest";
import { CURRENT_SPRINT_MIN_ELAPSED, medianSizes, p85Sizes, sprintElapsed, type TShirtCounts } from "../../src/metrics/tshirt-size";

const c = (P: number, M: number, G: number, GG: number): TShirtCounts => ({ P, M, G, GG, none: 0 } as TShirtCounts);

describe("sprint vigente no histórico do T-Shirt (regra de 10/12/2026)", () => {
  it("fração dos dias corridos da sprint", () => {
    const start = "2026-12-01T12:00:00Z";
    const end = "2026-12-15T12:00:00Z";
    expect(sprintElapsed(start, end, new Date("2026-12-08T12:00:00Z"))).toBe(0.5);
    expect(sprintElapsed(start, end, new Date("2026-12-04T12:00:00Z"))).toBeCloseTo(3 / 14);
    expect(sprintElapsed(start, end, new Date("2026-12-20T12:00:00Z"))).toBe(1);
    expect(sprintElapsed(undefined, end)).toBe(0);
  });

  it("entra só a partir de 50% dos dias corridos", () => {
    expect(CURRENT_SPRINT_MIN_ELAPSED).toBe(0.5);
    expect(sprintElapsed("2026-12-01T12:00:00Z", "2026-12-15T12:00:00Z", new Date("2026-12-07T12:00:00Z")) >= CURRENT_SPRINT_MIN_ELAPSED).toBe(false);
    expect(sprintElapsed("2026-12-01T12:00:00Z", "2026-12-15T12:00:00Z", new Date("2026-12-08T12:00:00Z")) >= CURRENT_SPRINT_MIN_ELAPSED).toBe(true);
  });

  it("3 concluídas + vigente: mediana de 4 valores (média dos dois do meio) e P85", () => {
    // P por sprint: 4, 6, 5 nas concluídas e 9 na vigente (squad rendendo mais)
    const sprints = [c(4, 2, 1, 0), c(6, 1, 0, 0), c(5, 2, 1, 0), c(9, 3, 1, 0)];
    expect(medianSizes(sprints.slice(0, 3)).P).toBe(5);
    expect(medianSizes(sprints).P).toBe(6); // (5 + 6) / 2 = 5,5 → arredondado
    expect(p85Sizes(sprints).P).toBeGreaterThanOrEqual(p85Sizes(sprints.slice(0, 3)).P);
  });
});
