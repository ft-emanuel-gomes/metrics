import { describe, it, expect } from "vitest";
import { availablePct, capToAvailable, describeElsewhere, sprintsOverlap, type ElsewhereAllocation } from "../../src/metrics/cross-squad-allocation";
import { decideSprintCapacity, type SprintCapacityConfig } from "../../src/metrics/capacity-resolution";

const at = (squadName: string, allocationPct: number): ElsewhereAllocation => ({ squadSlug: squadName.toLowerCase(), squadName, sprintName: "S3", allocationPct });

describe("atuação somando as squads (100% no total)", () => {
  it("exemplo do negócio: 50% na Squad 1 → 50% disponível na Squad 2", () => {
    expect(availablePct([at("Squad 1", 50)])).toBe(50);
    expect(availablePct([])).toBe(100);
    expect(availablePct([at("Squad 1", 60), at("Squad 3", 50)])).toBe(0); // nunca negativo
    expect(describeElsewhere([at("Squad Banking", 50), at("Squad Riscos", 0)])).toBe("50% na Squad Banking");
  });

  it("sobreposição de pelo menos 1 dia; sem datas compara o estado", () => {
    const s3 = { state: "active" as const, startDate: "2026-12-01T12:00:00Z", endDate: "2026-12-14T12:00:00Z" };
    expect(sprintsOverlap(s3, { state: "active", startDate: "2026-12-02T12:00:00Z", endDate: "2026-12-15T12:00:00Z" })).toBe(true);
    // Começa quando a outra termina (poucas horas em comum): não é o mesmo período
    expect(sprintsOverlap(s3, { state: "future", startDate: "2026-12-14T06:00:00Z", endDate: "2026-12-28T12:00:00Z" })).toBe(false);
    expect(sprintsOverlap({ state: "future" }, { state: "future", startDate: "2026-12-15T12:00:00Z", endDate: "2026-12-28T12:00:00Z" })).toBe(true);
    expect(sprintsOverlap({ state: "future" }, s3)).toBe(false);
  });

  it("limita ao disponível e informa quem foi ajustado", () => {
    const { members, cappedIds } = capToAvailable(
      [{ accountId: "ana", allocationPct: 100 }, { accountId: "bia", allocationPct: 40 }],
      new Map([["ana", 50], ["bia", 50]])
    );
    expect(members.map((m) => m.allocationPct)).toEqual([50, 40]);
    expect(cappedIds).toEqual(["ana"]);
  });
});

describe("decisão da capacidade com o disponível", () => {
  const base = {
    sprintId: 2,
    editable: true,
    autoBusinessDays: 10,
    legacy: null,
    activeMemberIds: ["ana", "bia"],
    defaultHoursPerDay: 6,
    squadTeamSize: 2,
    available: new Map([["ana", 50]]),
  };
  const prev: SprintCapacityConfig = {
    version: 2,
    source: "ajustada",
    members: [
      { accountId: "ana", allocationPct: 100, hoursPerDay: 6, hoursOverride: false },
      { accountId: "bia", allocationPct: 100, hoursPerDay: 6, hoursOverride: false },
    ],
  };

  it("opção 1: herança NÃO corta quem já estava na squad (acima de 100% só é sinalizado)", () => {
    const d = decideSprintCapacity({ ...base, own: null, previous: { sprintId: 1, config: prev } });
    expect(d.members.map((m) => m.allocationPct)).toEqual([100, 100]);
    expect(d.cappedMemberIds).toBeUndefined();
  });

  it("integrante NOVO na herança entra com o disponível", () => {
    const d = decideSprintCapacity({
      ...base,
      activeMemberIds: ["ana", "bia", "caio"],
      available: new Map([["ana", 50], ["caio", 30]]),
      own: null,
      previous: { sprintId: 1, config: prev },
    });
    expect(d.members.map((m) => [m.accountId, m.allocationPct])).toEqual([["ana", 100], ["bia", 100], ["caio", 30]]);
    expect(d.cappedMemberIds).toEqual(["caio"]);
  });

  it("squad sem configuração anterior (padrão) continua com todos a 100%, sem corte", () => {
    const d = decideSprintCapacity({ ...base, own: null, previous: null });
    expect(d.members.map((m) => m.allocationPct)).toEqual([100, 100]);
  });

  it("configuração já gravada não muda sozinha", () => {
    const d = decideSprintCapacity({ ...base, own: prev, previous: null });
    expect(d.members.map((m) => m.allocationPct)).toEqual([100, 100]);
    expect(d.cappedMemberIds).toBeUndefined();
  });
});
