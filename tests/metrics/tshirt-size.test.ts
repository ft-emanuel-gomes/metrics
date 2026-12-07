import { describe, it, expect } from "vitest";
import { compareWithHistory, medianSizes, p85Sizes, countSizes, sizeCards, sizeOfHours } from "../../src/metrics/tshirt-size";

describe("histórico × próxima sprint (mediana e P85, 3 faixas)", () => {
  const hist = (median: Record<string, number>, p85: Record<string, number>) => ({ median: { P: 0, M: 0, G: 0, GG: 0, ...median }, p85: { P: 0, M: 0, G: 0, GG: 0, ...p85 } });
  const next = (n: Record<string, number>) => ({ P: 0, M: 0, G: 0, GG: 0, none: 0, overMax: 0, ...n });
  it("até a mediana = dentro; entre a mediana e o P85 = atenção; acima do P85 = acima do histórico", () => {
    const rows = compareWithHistory(hist({ P: 6, M: 3, G: 1 }, { P: 9, M: 4, G: 2 }), next({ P: 6, M: 4, G: 5 }));
    expect(rows.map((r) => [r.size, r.median, r.p85, r.next, r.reading])).toEqual([
      ["P", 6, 9, 6, "dentro"],
      ["M", 3, 4, 4, "atencao"],
      ["G", 1, 2, 5, "acima"],
      ["GG", 0, 0, 0, "dentro"],
    ]);
  });
  it("LifeCycle de hoje: 4 P com mediana 3 e P85 5 = atenção; 2 M com mediana 1 e P85 1 = acima", () => {
    const rows = compareWithHistory(hist({ P: 3, M: 1 }, { P: 5, M: 1 }), next({ P: 4, M: 2 }));
    expect([rows[0].reading, rows[1].reading]).toEqual(["atencao", "acima"]);
  });
  it("GG é sempre quebrar antes, mesmo que o time já tenha entregue GG", () => {
    const rows = compareWithHistory(hist({ GG: 2 }, { GG: 3 }), next({ GG: 1 }));
    expect(rows.find((r) => r.size === "GG")?.reading).toBe("quebrar");
  });
  it("P85 por sprint: com 3 sprints fica perto do maior valor", () => {
    const mk = (p: number) => ({ P: p, M: 0, G: 0, GG: 0, none: 0, overMax: 0 });
    expect(p85Sizes([mk(23), mk(1), mk(5)]).P).toBe(18); // Banking
    expect(p85Sizes([mk(15), mk(8), mk(22)]).P).toBe(20); // Renda Fixa
    expect(p85Sizes([]).P).toBe(0);
  });
});
const h = (hours: number) => hours * 3600;

describe("tamanho pelas horas (8h por dia)", () => {
  it("faixas do slide: até 32h P, até 56h M, até 80h G, acima GG", () => {
    expect(sizeOfHours(24)).toBe("P");
    expect(sizeOfHours(32)).toBe("P");
    expect(sizeOfHours(36)).toBe("M"); // entre 4 e 5 dias: o próximo tamanho
    expect(sizeOfHours(56)).toBe("M");
    expect(sizeOfHours(72)).toBe("G");
    expect(sizeOfHours(80)).toBe("G");
    expect(sizeOfHours(96)).toBe("GG");
    expect(sizeOfHours(0)).toBeNull();
  });
});

describe("horas do card (regra da Ocupação)", () => {
  it("maior entre o card e a soma das subtasks, nunca soma os dois", () => {
    const [a, b] = sizeCards(
      [{ key: "A", originalEstimateSeconds: h(24) }, { key: "B", originalEstimateSeconds: h(10) }],
      [{ parentKey: "A", originalEstimateSeconds: h(8) }, { parentKey: "B", originalEstimateSeconds: h(30) }, { parentKey: "B", originalEstimateSeconds: h(18) }]
    );
    expect([a.hours, a.size]).toEqual([24, "P"]);
    expect([b.hours, b.size]).toEqual([48, "M"]);
  });

  it("desconta as subtasks canceladas da estimativa do card (LC-1316: 44h − 33h, 11h ativas = 11h)", () => {
    const [c] = sizeCards([{ key: "LC-1316", originalEstimateSeconds: h(44) }], [{ parentKey: "LC-1316", originalEstimateSeconds: h(11) }], [{ parentKey: "LC-1316", originalEstimateSeconds: h(33) }]);
    expect([c.hours, c.size]).toEqual([11, "P"]);
  });

  it("subtask de card cancelado não conta; card sem estimativa = sem tamanho", () => {
    const [c] = sizeCards([{ key: "X", originalEstimateSeconds: 0 }], [{ parentKey: "X", originalEstimateSeconds: h(8), parentStatus: "Cancelado" }]);
    expect(c.size).toBeNull();
  });

  it("acima de 120h é GG com o selo; acima de 480h é descartado como na Ocupação", () => {
    const [gg, invalid] = sizeCards([{ key: "G1", originalEstimateSeconds: h(160) }, { key: "G2", originalEstimateSeconds: h(600) }], []);
    expect([gg.size, gg.overMax]).toEqual(["GG", true]);
    expect(invalid.size).toBeNull();
  });
});

describe("contagem e mediana", () => {
  it("mediana por sprint: uma sprint fora da curva não puxa o histórico", () => {
    const mk = (p: number, m: number, g: number) => ({ P: p, M: m, G: g, GG: 0, none: 0, overMax: 0 });
    // P: 6, 5, 20 → mediana 6 (a média seria 10); com 2 sprints, média dos dois do meio arredondada
  });
  it("conta sem estimativa e GG acima de 15 dias à parte", () => {
    const counts = countSizes([{ key: "a", hours: 0, size: null }, { key: "b", hours: 130, size: "GG", overMax: true }, { key: "c", hours: 10, size: "P" }]);
    expect(counts).toEqual({ P: 1, M: 0, G: 0, GG: 1, none: 1, overMax: 1 });
  });
});
