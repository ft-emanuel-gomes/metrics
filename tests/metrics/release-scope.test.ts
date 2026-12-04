import { describe, it, expect } from "vitest";
import {
  classifyReleaseItem,
  countReleaseScope,
  endOfDayBrtMs,
  startOfDayBrtMs,
  type ReleaseScopeItem,
  type ReleaseWindow,
} from "@/metrics/release-scope";

const R3 = "R3 - TESTE";
const win: ReleaseWindow = { name: R3, startMs: startOfDayBrtMs("2026-08-01"), endMs: endOfDayBrtMs("2026-10-31") };

function item(partial: Partial<ReleaseScopeItem> & { histories?: ReleaseScopeItem["histories"] }): ReleaseScopeItem {
  return { key: "FT-1", issueType: "feature", status: "To Do", created: "2026-06-01T10:00:00.000-0300", inReleaseNow: true, histories: [], ...partial };
}
const fv = (created: string, fromString: string | null, toString: string | null) => ({ created, items: [{ field: "Fix Version", fromString, toString }] });
const st = (created: string, fromString: string, toString: string) => ({ created, items: [{ field: "status", fromString, toString }] });

describe("classifyReleaseItem", () => {
  it("usa o status do último dia da release, não o de hoje", () => {
    const i = item({
      status: "Concluído",
      histories: [st("2026-09-10T12:00:00.000-0300", "To Do", "In Progress"), st("2026-11-15T12:00:00.000-0300", "In Progress", "Concluído")],
    });
    expect(classifyReleaseItem(i, win)).toBe("inProgress");
  });

  it("conta concluído até o fim do último dia (23:59 de Brasília)", () => {
    const i = item({ status: "Concluído", histories: [st("2026-10-31T23:30:00.000-0300", "In Progress", "Concluído")] });
    expect(classifyReleaseItem(i, win)).toBe("done");
  });

  it("item movido para outra release depois de ter estado na janela é replanejado", () => {
    const i = item({ inReleaseNow: false, histories: [fv("2026-09-20T09:00:00.000-0300", R3, "R4 - OUTRA")] });
    expect(classifyReleaseItem(i, win)).toBe("replanned");
  });

  it("item movido para o fixVersion Rejeitados é replanejado", () => {
    const i = item({ inReleaseNow: false, histories: [fv("2026-09-20T09:00:00.000-0300", R3, "Rejeitados")] });
    expect(classifyReleaseItem(i, win)).toBe("replanned");
  });

  it("item que entrou na release depois do fim do período não é compromisso", () => {
    const i = item({ histories: [fv("2026-11-20T09:00:00.000-0300", null, R3)] });
    expect(classifyReleaseItem(i, win)).toBeNull();
  });

  it("item que entrou no meio da janela é compromisso", () => {
    const i = item({ histories: [fv("2026-09-01T09:00:00.000-0300", null, R3)] });
    expect(classifyReleaseItem(i, win)).toBe("pending");
  });

  it("item que entrou depois do 1º dia e saiu antes do fim não é replanejado nem compromisso", () => {
    const i = item({
      inReleaseNow: false,
      histories: [fv("2026-09-01T09:00:00.000-0300", null, R3), fv("2026-09-20T09:00:00.000-0300", R3, "R4 - OUTRA")],
    });
    expect(classifyReleaseItem(i, win)).toBeNull();
  });

  it("item que já estava no 1º dia e saiu é replanejado ao sair para outra release", () => {
    const i = item({ inReleaseNow: false, histories: [fv("2026-08-20T09:00:00.000-0300", R3, "R4 - OUTRA")] });
    expect(classifyReleaseItem(i, win)).toBe("replanned");
  });

  it("item que nunca esteve na release fica de fora", () => {
    const i = item({ inReleaseNow: false, histories: [] });
    expect(classifyReleaseItem(i, win)).toBeNull();
  });

  it("status Cancelado/Rejeitado no fim do período vira a 5ª categoria", () => {
    const i = item({ status: "Cancelado", histories: [st("2026-09-10T12:00:00.000-0300", "To Do", "Cancelado")] });
    expect(classifyReleaseItem(i, win)).toBe("canceled");
  });
});

describe("countReleaseScope", () => {
  it("soma as cinco categorias no total do compromisso", () => {
    const items = [
      item({ key: "A", status: "Concluído" }),
      item({ key: "B", status: "In Progress" }),
      item({ key: "C", status: "To Do" }),
      item({ key: "D", inReleaseNow: false, histories: [fv("2026-09-20T09:00:00.000-0300", R3, "R4 - OUTRA")] }),
      item({ key: "E", status: "Rejeitado" }),
      item({ key: "F", inReleaseNow: false }),
    ];
    expect(countReleaseScope(items, win)).toEqual({ total: 5, done: 1, inProgress: 1, pending: 1, replanned: 1, canceled: 1 });
  });
});
