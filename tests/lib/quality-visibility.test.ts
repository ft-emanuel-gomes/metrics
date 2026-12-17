import { describe, expect, it } from "vitest";
import { hasBugCycleTimeData, hasQualityData } from "../../src/lib/quality-visibility";

describe("visibilidade de Qualidade e CT de correção", () => {
  it("Qualidade só com defeito concluído", () => {
    expect(hasQualityData(undefined)).toBe(false);
    expect(hasQualityData([])).toBe(false);
    expect(hasQualityData([{ bugs: 0, subBugs: 0 }])).toBe(false);
    expect(hasQualityData([{ bugs: 0, subBugs: 0 }, { bugs: 0, subBugs: 2 }])).toBe(true);
  });
  it("CT de correção só com P85 calculável", () => {
    expect(hasBugCycleTimeData(null)).toBe(false);
    expect(hasBugCycleTimeData([])).toBe(false);
    expect(hasBugCycleTimeData([{ all: { p85: null } }])).toBe(false);
    expect(hasBugCycleTimeData([{ all: { p85: null } }, { all: { p85: 3 } }])).toBe(true);
  });
});