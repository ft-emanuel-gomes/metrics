import { describe, it, expect } from "vitest";
import { calculateWipAging, findFlowStart, findUpstreamStart } from "../../src/metrics/wip-aging";
import { isBacklogStatus } from "../../src/config/status-mapping";

// Regra de 09/12/2026: o WIP Aging conta os dias no fluxo a partir do ponto de compromisso (Em Progresso).
const tr = (fromStatus: string, toStatus: string, timestamp: string) => ({ fromStatus, toStatus, timestamp });
const REF = new Date("2026-12-10T12:00:00Z");

describe("WIP Aging a partir de Em Progresso", () => {
  it("o tempo em To Do não conta: começa na entrada em Em Progresso", () => {
    const t = [tr("Backlog", "To Do", "2026-11-20T12:00:00Z"), tr("To Do", "In Progress", "2026-12-01T12:00:00Z")];
    expect(findFlowStart(t, "2026-11-01T12:00:00Z")).toBe("2026-12-01T12:00:00Z");
    const res = calculateWipAging([{ key: "LC-1", summary: "x", status: "In Progress", created: "2026-11-01T12:00:00Z", transitions: t }], REF);
    expect(res.issues[0].agingDays).toBe(9);
  });

  it("cards em To Do aparecem como ESPERA (gargalo), fora da contagem de fluxo", () => {
    const res = calculateWipAging(
      [
        { key: "LC-1", summary: "x", status: "To Do", created: "2026-11-01T12:00:00Z", transitions: [tr("Backlog", "To Do", "2026-11-20T12:00:00Z")] },
        { key: "LC-2", summary: "y", status: "Code Review", created: "2026-11-01T12:00:00Z", transitions: [tr("To Do", "Code Review", "2026-12-05T12:00:00Z")] },
      ],
      REF
    );
    expect(res.totalWip).toBe(1);
    expect(res.issues.map((i) => i.key)).toEqual(["LC-2"]);
    expect(res.issues[0].agingDays).toBe(5); // pulou Em Progresso: conta do primeiro status depois dele
    // To Do continua visível: 0 dias no fluxo (base do gráfico), 20 dias parado em To Do só no tooltip
    expect(res.waiting).toEqual([expect.objectContaining({ key: "LC-1", agingDays: 0, daysInCurrentStatus: 20, waiting: true })]);
    expect(res.buckets.reduce((s, b) => s + b.count, 0)).toBe(1);
  });

  it("To Do há mais de 5 dias = atenção (círculo amarelo); 5 dias ou menos, não", () => {
    const res = calculateWipAging(
      [
        { key: "LC-1", summary: "a", status: "To Do", created: "2026-11-01T12:00:00Z", transitions: [tr("Backlog", "To Do", "2026-12-04T12:00:00Z")] }, // 6d
        { key: "LC-2", summary: "b", status: "To Do", created: "2026-11-01T12:00:00Z", transitions: [tr("Backlog", "To Do", "2026-12-05T12:00:00Z")] }, // 5d
      ],
      REF
    );
    const byKey = new Map((res.waiting ?? []).map((w) => [w.key, w]));
    expect(byKey.get("LC-1")!.attention).toBe(true);
    expect(byKey.get("LC-2")!.attention).toBeUndefined();
  });

  it("Backlog parado há muito tempo não ganha atenção (regra só do To Do)", () => {
    const res = calculateWipAging(
      [{ key: "RF-9", summary: "x", status: "Backlog", created: "2026-09-01T12:00:00Z", transitions: [] }],
      REF,
      findUpstreamStart,
      { isWaiting: isBacklogStatus }
    );
    expect(res.waiting?.[0].attention).toBeUndefined();
  });

  it("WIP Upstream: Backlog aparece como espera, Business Definition em diante conta", () => {
    const res = calculateWipAging(
      [
        { key: "RF-1", summary: "x", status: "Backlog", created: "2026-09-01T12:00:00Z", transitions: [] },
        { key: "RF-2", summary: "y", status: "Business Definition", created: "2026-09-01T12:00:00Z", transitions: [tr("Backlog", "Business Definition", "2026-12-01T12:00:00Z")] },
      ],
      REF,
      findUpstreamStart,
      { isWaiting: isBacklogStatus }
    );
    expect(res.issues.map((i) => [i.key, i.agingDays])).toEqual([["RF-2", 9]]);
    expect(res.waiting?.map((i) => [i.key, i.agingDays, i.daysInCurrentStatus])).toEqual([["RF-1", 0, 100]]);
  });

  it("voltar para To Do zera; recomeça na próxima entrada em Em Progresso", () => {
    const t = [
      tr("To Do", "In Progress", "2026-11-20T12:00:00Z"),
      tr("In Progress", "To Do", "2026-11-25T12:00:00Z"),
      tr("To Do", "In Progress", "2026-12-04T12:00:00Z"),
    ];
    expect(findFlowStart(t, "2026-11-01T12:00:00Z")).toBe("2026-12-04T12:00:00Z");
  });

  it("criado já em Em Progresso: conta da criação", () => {
    const t = [tr("In Progress", "Code Review", "2026-12-05T12:00:00Z")];
    expect(findFlowStart(t, "2026-12-01T12:00:00Z")).toBe("2026-12-01T12:00:00Z");
  });
});
