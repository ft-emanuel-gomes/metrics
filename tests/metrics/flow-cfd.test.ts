import { describe, it, expect } from "vitest";
import { buildCfd, buildFunnelDay, cfdColumnOf, statusAt, type FlowCard } from "../../src/metrics/flow-cfd";

// Datas em Brasília: 12:00Z = 09:00 BRT do mesmo dia
const card = (key: string, created: string, current: string, transitions: [string, string, string][]): FlowCard => ({
  key,
  summary: key,
  issueType: "Story",
  created,
  currentStatus: current,
  transitions: transitions.map(([timestamp, fromStatus, toStatus]) => ({ timestamp, fromStatus, toStatus })),
});

const A = card("RF-1", "2026-12-01T12:00:00Z", "In Progress", [
  ["2026-12-02T12:00:00Z", "Backlog", "Business Definition"],
  ["2026-12-03T12:00:00Z", "Business Definition", "Refinamento Técnico"],
  ["2026-12-04T12:00:00Z", "Refinamento Técnico", "Selected for Development"],
  ["2026-12-05T12:00:00Z", "Selected for Development", "In Progress"],
]);
const B = card("RF-2", "2026-11-01T12:00:00Z", "Concluído", [["2026-12-03T12:00:00Z", "Test", "Concluído"]]);
const OLD_DONE = card("RF-3", "2026-10-01T12:00:00Z", "Concluído", [["2026-11-10T12:00:00Z", "Test", "Concluído"]]);
const NOW = new Date("2026-12-05T20:00:00Z").getTime();

describe("CFD e Funil do Upstream (regra de 10/12/2026)", () => {
  it("status do Jira → faixa do CFD (Backlog fica fora)", () => {
    expect(cfdColumnOf("Selected for Development")).toBe("Selecionado para Desenvolvimento");
    expect(cfdColumnOf("REFINAMENTO TÉCNICO")).toBe("Refinamento Técnico");
    expect(cfdColumnOf("Backlog")).toBeNull();
    expect(cfdColumnOf("Lista de Pendências")).toBeNull();
  });

  it("status no instante pelo changelog", () => {
    expect(statusAt(A, new Date("2026-12-01T20:00:00Z").getTime())).toBe("Backlog");
    expect(statusAt(A, new Date("2026-12-03T20:00:00Z").getTime())).toBe("Refinamento Técnico");
  });

  it("CFD por dia; Concluído acumula só o que foi concluído no período", () => {
    const cfd = buildCfd([A, B, OLD_DONE], "2026-12-01", NOW);
    expect(cfd.days.map((d) => d.date)).toEqual(["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"]);
    const d = Object.fromEntries(cfd.days.map((x) => [x.date, x.counts]));
    expect(d["2026-12-02"]["Business Definition"]).toBe(1);
    expect(d["2026-12-03"]["Refinamento Técnico"]).toBe(1);
    expect(d["2026-12-03"]["Concluído"]).toBe(1); // RF-2; RF-3 foi concluído antes do período
    expect(d["2026-12-05"]["In Progress"]).toBe(1);
    expect(cfd.summary.arrivals).toBe(1); // RF-1 entrou no fluxo no período (RF-2 já estava em Test)
    expect(cfd.summary.completed).toBe(1);
  });

  it("tempo médio do status = WIP médio ÷ saída diária do PRÓPRIO status (regra de 11/12/2026)", () => {
    const cfd = buildCfd([A, B, OLD_DONE], "2026-12-01", NOW);
    const col = (name: string) => cfd.summary.columns.find((c) => c.column === name)!;
    // Business Definition: 1 card só no dia 02 → WIP médio 1/5 = 0,2; 1 saída em 5 dias = 0,2/dia → 1 dia
    expect(col("Business Definition")).toMatchObject({ avgWip: 0.2, exitRate: 0.2, avgDays: 1 });
    // In Progress: entrou no dia 05 e não saiu → sem saída no período = sem tempo médio
    expect(col("In Progress").exitRate).toBe(0);
    expect(col("In Progress").avgDays).toBeNull();
  });

  it("funil do dia: diferença, avanço, entrada do Backlog e movidos para Selecionado", () => {
    const d2 = buildFunnelDay([A], "2026-12-02", NOW);
    expect(d2.enteredFromBacklog).toBe(1);
    expect(d2.stages[0]).toMatchObject({ stage: "Business Definition", count: 1, previous: 0, delta: 1, entered: 1, left: 0 });
    // No dia seguinte o card sai de Business Definition: ontem 1 + entraram 0 − saíram 1 = hoje 0
    expect(buildFunnelDay([A], "2026-12-03", NOW).stages[0]).toMatchObject({ previous: 1, count: 0, entered: 0, left: 1, delta: -1 });
    const d3 = buildFunnelDay([A], "2026-12-03", NOW);
    // Business Definition → Refinamento Técnico (pulou Refinamento de Negócio): cruza as duas primeiras fronteiras
    expect(d3.moves.map((m) => m.forward)).toEqual([1, 1, 0]);
    const d4 = buildFunnelDay([A], "2026-12-04", NOW);
    expect(d4.toSelected).toEqual({ total: 1, byOrigin: { "Refinamento Técnico": 1 } });
    expect(d4.selected).toMatchObject({ count: 1, delta: 1 });
  });
});
