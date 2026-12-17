import { describe, it, expect } from "vitest";
import { planBoardRows, visibleWidgetIds, type BoardWidget } from "../../src/lib/board-layout";
import { DEFAULT_BOARDS, WIDGET_TITLES } from "../../src/config/widgets";

const w = (id: string, span: "half" | "full", node: string | null = id): BoardWidget<string> => ({ id, span, node });
const shape = (rows: ReturnType<typeof planBoardRows<string>>) => rows.map((r) => `${r.kind}:${r.items.map((i) => i.id).join("+")}`);

describe("motor de layout: sem buraco, qualquer que seja a quantidade de gráficos", () => {
  it("dois half seguidos formam um par; full ocupa a linha toda", () => {
    const rows = planBoardRows([w("kpis", "full"), w("a", "half"), w("b", "half"), w("c", "half"), w("d", "half"), w("tabela", "full")]);
    expect(shape(rows)).toEqual(["single:kpis", "pair:a+b", "pair:c+d", "single:tabela"]);
  });

  it("half que ficaria sozinho no fim ocupa a linha toda (era a coluna vazia do print)", () => {
    expect(shape(planBoardRows([w("a", "half"), w("b", "half"), w("c", "half")]))).toEqual(["pair:a+b", "single:c"]);
  });

  it("half que ficaria sozinho antes de um full também ocupa a linha toda", () => {
    expect(shape(planBoardRows([w("a", "half"), w("tabela", "full"), w("b", "half"), w("c", "half")]))).toEqual(["single:a", "single:tabela", "pair:b+c"]);
  });

  it("gráfico sem conteúdo (null) não ocupa espaço e os de baixo sobem e se reagrupam", () => {
    const base = [w("eficiencia", "half"), w("qualidade", "half"), w("percentis", "half"), w("forecast", "half")];
    expect(shape(planBoardRows(base))).toEqual(["pair:eficiencia+qualidade", "pair:percentis+forecast"]);
    // Sem Transbordo e Qualidade: nenhuma coluna fica vazia
    const sem = base.map((x) => (x.id === "qualidade" ? { ...x, node: null } : x));
    expect(shape(planBoardRows(sem))).toEqual(["pair:eficiencia+percentis", "single:forecast"]);
  });

  it("lista vazia, ou toda sem conteúdo, não gera linhas", () => {
    expect(planBoardRows([])).toEqual([]);
    expect(planBoardRows([w("a", "half", null), w("b", "full", null)])).toEqual([]);
  });

  it("mantém a ordem recebida e descarta só os sem conteúdo (undefined e false também)", () => {
    const rows = planBoardRows<string>([
      { id: "a", span: "half", node: "a" },
      { id: "x", span: "half", node: undefined },
      { id: "y", span: "half", node: false },
      { id: "b", span: "half", node: "b" },
    ]);
    expect(shape(rows)).toEqual(["pair:a+b"]);
  });

  it("visibleWidgetIds respeita ocultos e sem conteúdo", () => {
    const list = [w("a", "half"), w("b", "half", null), w("c", "full")];
    expect(visibleWidgetIds(list, new Set(["c"]))).toEqual(["a"]);
  });
});

describe("catálogo das telas", () => {
  it("todo gráfico de toda tela tem título e id sem repetição dentro da tela", () => {
    for (const [board, slots] of Object.entries(DEFAULT_BOARDS)) {
      const ids = slots.map((s) => s.id);
      expect(new Set(ids).size, board).toBe(ids.length);
      for (const id of ids) expect(WIDGET_TITLES[id], `${board}/${id}`).toBeTruthy();
    }
  });

  it("Visão Geral completa fecha em linhas cheias; sem Qualidade e CT de correção não sobra coluna vazia", () => {
    const all = DEFAULT_BOARDS["visao-geral"].map((s) => ({ id: s.id, span: s.span, node: s.id }));
    const rows = planBoardRows(all);
    expect(rows.filter((r) => r.kind === "pair").every((r) => r.items.length === 2)).toBe(true);
    const sem = all.map((x) => (x.id === "quality" || x.id === "bug-cycle-time" ? { ...x, node: null as string | null } : x));
    const rowsSem = planBoardRows(sem);
    // Eficiência fica com Transbordo e Percentis com Forecast: nenhuma coluna vazia
    expect(shape(rowsSem)).toContain("pair:flow-efficiency+spillover");
    expect(shape(rowsSem)).toContain("pair:percentiles+forecast");
  });
});
