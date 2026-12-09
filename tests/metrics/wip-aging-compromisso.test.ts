import { describe, it, expect } from "vitest";
import { calculateWipAging, findFlowStart } from "../../src/metrics/wip-aging";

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

  it("cards em To Do ficam fora do WIP Aging", () => {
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
