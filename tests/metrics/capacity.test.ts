import { describe, it, expect } from "vitest";
import {
  computeCapacity,
  computeLegacyCapacity,
  inheritSprintCapacity,
  summarizeComposition,
  validateActingRole,
  validateAllocationPct,
  validateHoursPerDay,
  ROLE_LABEL,
  type SprintMemberCapacity,
} from "../../src/metrics/capacity";

const m = (accountId: string, allocationPct: number, hoursPerDay = 6, hoursOverride = false): SprintMemberCapacity => ({
  accountId,
  allocationPct,
  hoursPerDay,
  hoursOverride,
});

describe("computeCapacity", () => {
  it("exemplo do requisito: 5 a 100% e 1 a 50%, 6h, 10 dias = 330h", () => {
    const team = [m("a", 100), m("b", 100), m("c", 100), m("d", 100), m("e", 100), m("f", 50)];
    const r = computeCapacity(team, 10);
    expect(r.capacityHours).toBe(330);
    expect(r.fte).toBe(5.5);
    expect(r.headcount).toBe(6);
    expect(r.hoursPerDayTotal).toBe(33);
  });

  it("0% é ausência: não soma e não conta como pessoa", () => {
    const r = computeCapacity([m("a", 100), m("b", 0)], 10);
    expect(r.capacityHours).toBe(60);
    expect(r.headcount).toBe(1);
  });

  it("horas diferentes por integrante", () => {
    // 7h × 100% + 6h × 50% = 10h/dia × 10 dias = 100h
    const r = computeCapacity([m("a", 100, 7, true), m("b", 50, 6)], 10);
    expect(r.capacityHours).toBe(100);
  });

  it("igual à conta antiga quando todos estão a 100% e 6h", () => {
    const team = Array.from({ length: 6 }, (_, i) => m(String(i), 100));
    expect(computeCapacity(team, 10).capacityHours).toBe(computeLegacyCapacity(6, 6, 10).capacityHours);
  });
});

describe("inheritSprintCapacity", () => {
  const previous = [m("a", 50), m("b", 100, 7, true), m("c", 80)];

  it("mantém o % de quem continua; as horas são sempre o valor global (sem ajuste por integrante, 16/12/2026)", () => {
    const r = inheritSprintCapacity(previous, ["a", "b"], 6);
    expect(r).toEqual([m("a", 50, 6, false), m("b", 100, 6, false)]);
  });

  it("mantém a atuação (função) de quem continua; integrante novo entra sem atuação", () => {
    const withRoles = [{ ...m("a", 50), role: "backend" as const }, { ...m("b", 100), role: "qa" as const }];
    const r = inheritSprintCapacity(withRoles, ["a", "b", "z"], 6);
    expect(r.map((x) => x.role)).toEqual(["backend", "qa", undefined]);
  });

  it("sem override, as horas seguem o padrão atual", () => {
    const r = inheritSprintCapacity([m("a", 50, 6)], ["a"], 8);
    expect(r[0].hoursPerDay).toBe(8);
  });

  it("integrante novo entra a 100% com as horas padrão e desvinculado sai", () => {
    const r = inheritSprintCapacity(previous, ["a", "z"], 6);
    expect(r.map((x) => x.accountId)).toEqual(["a", "z"]);
    expect(r[1]).toEqual(m("z", 100, 6, false));
  });

  it("sem sprint anterior: todos a 100% com as horas padrão", () => {
    const r = inheritSprintCapacity(null, ["a", "b"], 6);
    expect(r.every((x) => x.allocationPct === 100 && x.hoursPerDay === 6)).toBe(true);
  });

  it("herda a capacidade configurada, nunca a alocação (60h de capacidade, 30h alocadas → 60h)", () => {
    // A função só recebe configuração: o engenheiro a 100% × 6h × 10 dias = 60h continua 60h na próxima sprint
    const next = inheritSprintCapacity([m("eng", 100)], ["eng"], 6);
    expect(computeCapacity(next, 10).capacityHours).toBe(60);
  });
});

describe("validações", () => {
  it("% de atuação: 0 a 100 em passos de 5", () => {
    expect(validateAllocationPct(55)).toBe(55);
    expect(() => validateAllocationPct(52)).toThrow();
    expect(() => validateAllocationPct(105)).toThrow();
    expect(() => validateAllocationPct(-5)).toThrow();
  });

  it("horas por dia: 1 a 12 em passos de 0,5", () => {
    expect(validateHoursPerDay(6.5)).toBe(6.5);
    expect(() => validateHoursPerDay(6.3)).toThrow();
    expect(() => validateHoursPerDay(0.5)).toThrow();
    expect(() => validateHoursPerDay(13)).toThrow();
  });
});

describe("Atuação (função) e resumo da composição (16/12/2026)", () => {
  const r = (accountId: string, pct: number, role?: "qa" | "frontend" | "mobile" | "backend") => ({ ...m(accountId, pct, 8), ...(role ? { role } : {}) });

  it("valida a atuação: as quatro funções, vazio = não definida", () => {
    expect(validateActingRole("qa")).toBe("qa");
    expect(validateActingRole("backend")).toBe("backend");
    expect(validateActingRole(null)).toBeUndefined();
    expect(validateActingRole("")).toBeUndefined();
    expect(() => validateActingRole("devops")).toThrow(/Atuação inválida/);
    expect(ROLE_LABEL.frontend).toBe("Engineering Frontend");
  });

  it("resumo: pessoas, equivalentes e horas por função; as quatro funções sempre aparecem", () => {
    const team = [r("a", 100, "backend"), r("b", 50, "backend"), r("c", 100, "frontend"), r("d", 100, "qa"), r("e", 0, "mobile")];
    const s = summarizeComposition(team, 10);
    expect(s.map((x) => x.label)).toEqual(["Quality Assurance", "Engineering Frontend", "Engineering Mobile", "Engineering Backend"]);
    const by = Object.fromEntries(s.map((x) => [x.role, x]));
    expect(by.backend).toMatchObject({ people: 2, fte: 1.5, capacityHours: 120 }); // (8×1 + 8×0,5) × 10
    expect(by.frontend).toMatchObject({ people: 1, fte: 1, capacityHours: 80 });
    expect(by.qa).toMatchObject({ people: 1, fte: 1, capacityHours: 80 });
    expect(by.mobile).toMatchObject({ people: 0, fte: 0, capacityHours: 0 }); // 0% = ausente: não soma
  });

  it("'Não definida' só aparece quando há alguém sem função, e a soma das horas bate com a capacidade", () => {
    expect(summarizeComposition([r("a", 100, "qa")], 10).some((x) => x.role === null)).toBe(false);
    const team = [r("a", 100, "qa"), r("b", 100), r("c", 50, "mobile")];
    const s = summarizeComposition(team, 10);
    expect(s[s.length - 1]).toMatchObject({ role: null, label: "Não definida", people: 1, capacityHours: 80 });
    expect(s.reduce((sum, x) => sum + x.capacityHours, 0)).toBe(computeCapacity(team, 10).capacityHours);
  });
});
