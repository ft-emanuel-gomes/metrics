import { describe, it, expect } from "vitest";
import type { FlowCard } from "../../src/metrics/flow-cfd";
import { pmHandoffMs, pmStartMs, pmHandoffsInWindow, upstreamWindowNumbers, readyStockAt, stockCoverage, downstreamMedianThroughput } from "../../src/metrics/upstream-big-numbers";

const card = (key: string, created: string, current: string, transitions: [string, string, string][], issueType = "História"): FlowCard => ({
  key,
  summary: key,
  issueType,
  created,
  currentStatus: current,
  transitions: transitions.map(([timestamp, fromStatus, toStatus]) => ({ timestamp, fromStatus, toStatus })),
});
const ms = (iso: string) => new Date(iso).getTime();

// Business Definition 01/12 → Ref. Negócio 03/12 → liberado para Ref. Técnico 06/12 (5 dias) → Selecionado 08/12
const A = card("RF-1", "2026-11-30T12:00:00Z", "Selected for Development", [
  ["2026-12-01T12:00:00Z", "Backlog", "Business Definition"],
  ["2026-12-03T12:00:00Z", "Business Definition", "Refinamento de Negócio"],
  ["2026-12-06T12:00:00Z", "Refinamento de Negócio", "Refinamento Técnico"],
  ["2026-12-08T12:00:00Z", "Refinamento Técnico", "Selected for Development"],
]);
// Pulou Business Definition: começa em Ref. Negócio (02/12) e foi liberado em 04/12, liberado de novo em 09/12 (vale a última)
const B = card("RF-2", "2026-11-20T12:00:00Z", "Refinamento Técnico", [
  ["2026-12-02T12:00:00Z", "Backlog", "Refinamento de Negócio"],
  ["2026-12-04T12:00:00Z", "Refinamento de Negócio", "Refinamento Técnico"],
  ["2026-12-05T12:00:00Z", "Refinamento Técnico", "Refinamento de Negócio"],
  ["2026-12-09T12:00:00Z", "Refinamento de Negócio", "Refinamento Técnico"],
], "Bug");
// Liberado em 05/12, mas voltou para Business Definition: fora
const C = card("RF-3", "2026-12-01T12:00:00Z", "Business Definition", [
  ["2026-12-05T12:00:00Z", "Business Definition", "Refinamento Técnico"],
  ["2026-12-07T12:00:00Z", "Refinamento Técnico", "Business Definition"],
]);
// Criado em Business Definition às 09h e liberado no mesmo dia: mínimo de 1 dia
const D = card("RF-4", "2026-12-06T12:00:00Z", "In Progress", [
  ["2026-12-06T15:00:00Z", "Business Definition", "Refinamento Técnico"],
  ["2026-12-07T12:00:00Z", "Refinamento Técnico", "In Progress"],
]);
// Nunca passou pelo PM (Backlog direto para Ref. Técnico): fora
const E = card("RF-5", "2026-12-01T12:00:00Z", "Refinamento Técnico", [["2026-12-06T12:00:00Z", "Backlog", "Refinamento Técnico"]]);

describe("Big numbers do Upstream: ciclo do PM (regra de 11/12/2026)", () => {
  it("início = primeira entrada em Business Definition; sem ela, em Refinamento de Negócio", () => {
    expect(pmStartMs(A)).toBe(ms("2026-12-01T12:00:00Z"));
    expect(pmStartMs(B)).toBe(ms("2026-12-02T12:00:00Z"));
    expect(pmStartMs(D)).toBe(ms("2026-12-06T12:00:00Z")); // criado em Business Definition
    expect(pmStartMs(E)).toBeNull();
  });

  it("liberação = ÚLTIMA saída de uma etapa do PM para Refinamento Técnico ou adiante", () => {
    expect(pmHandoffMs(A)).toBe(ms("2026-12-06T12:00:00Z"));
    expect(pmHandoffMs(B)).toBe(ms("2026-12-09T12:00:00Z"));
    expect(pmHandoffMs(E)).toBeNull();
  });

  it("vazão e cycle time da janela: revertidos e cards sem PM ficam fora; mínimo de 1 dia", () => {
    const all = [A, B, C, D, E];
    const done = pmHandoffsInWindow(all, ms("2026-12-05T00:00:00Z"), ms("2026-12-10T00:00:00Z"));
    expect(Object.fromEntries(done.map((d) => [d.key, d.days]))).toEqual({ "RF-1": 5, "RF-2": 7, "RF-4": 1 });
    const n = upstreamWindowNumbers(all, ms("2026-12-05T00:00:00Z"), ms("2026-12-10T00:00:00Z"));
    expect(n.throughput.total).toBe(3);
    expect(n.throughput.byType).toEqual([{ type: "História", count: 2 }, { type: "Bug", count: 1 }]);
    expect(n.cycleTime.p85).toBe(7); // PERCENTILE.INC de [1, 5, 7] = 6,4 → CEILING = 7
  });

  it("liberação fora da janela não conta", () => {
    expect(pmHandoffsInWindow([A], ms("2026-12-07T00:00:00Z"), ms("2026-12-10T00:00:00Z"))).toEqual([]);
  });

  it("estoque pronto = cards em Selecionado para Desenvolvimento no instante; cobertura pela vazão média", () => {
    expect(readyStockAt([A, B, D], ms("2026-12-08T20:00:00Z"))).toBe(1);
    expect(readyStockAt([A, B, D], ms("2026-12-07T20:00:00Z"))).toBe(0);
    expect(stockCoverage(22, 18)).toBe(1.2);
  });

  it("mediana do Downstream: 3 concluídas + vigente só depois de 50% dos dias corridos da sprint", () => {
    const sprint = { throughput: 6, startDate: "2026-12-01T12:00:00Z", endDate: "2026-12-11T12:00:00Z" };
    // 40% da sprint: vigente fica fora
    expect(downstreamMedianThroughput([20, 22, 24], sprint, new Date("2026-12-05T12:00:00Z"))).toEqual({ median: 22, count: 3, includesCurrent: false });
    // 50% da sprint: vigente entra; mediana de [6, 20, 22, 24] = 21 (a média daria 18)
    expect(downstreamMedianThroughput([20, 22, 24], sprint, new Date("2026-12-06T12:00:00Z"))).toEqual({ median: 21, count: 4, includesCurrent: true });
    // Sem sprint vigente ativa: só as concluídas; sem nada, sem média
    expect(downstreamMedianThroughput([20, 22, 24], null).median).toBe(22);
    expect(downstreamMedianThroughput([], null)).toEqual({ median: null, count: 0, includesCurrent: false });
    expect(stockCoverage(5, null)).toBeNull();
  });
});
