import { describe, it, expect } from "vitest";
import { isKpiVisible, kpiGridClass, kpiItemsFor, visibleKpis } from "../../src/lib/kpi-visibility";
import { hiddenWidgetsOf, DEFAULT_TEMPLATES, mergeView } from "../../src/lib/view-config";
import { DEFAULT_BOARDS, KPI_WIDGET } from "../../src/config/widgets";
import type { KpiItem, KpiSummary } from "../../src/adapters/types";

const kpi = (label: string): KpiItem => ({ label, value: "1", numericValue: 1, status: "good", delta: "", deltaDirection: "flat" } as unknown as KpiItem);
const summary = (spilloverLabel = "Transbordo"): KpiSummary =>
  ({
    cycleTime: kpi("Cycle Time P85"),
    throughput: kpi("Vazão"),
    flowEfficiency: kpi("Eficiência de Fluxo"),
    spilloverOrWip: kpi(spilloverLabel),
    occupation: kpi("Ocupação"),
    wipAging: kpi("WIP Aging"),
  }) as unknown as KpiSummary;
const labels = (items: KpiItem[]) => items.map((i) => i.label);

describe("Big Number acompanha o gráfico dele", () => {
  it("gráfico oculto = Big Number oculto; os outros ficam", () => {
    const hidden = new Set(["cycle-time"]);
    expect(isKpiVisible("Cycle Time P85", hidden)).toBe(false);
    expect(isKpiVisible("Vazão", hidden)).toBe(true);
    expect(isKpiVisible("Cycle Time P85")).toBe(true);
    expect(isKpiVisible("Big Number sem gráfico", hidden)).toBe(true);
  });

  it("todo Big Number do mapeamento aponta para um gráfico que existe numa tela", () => {
    const all = new Set(Object.values(DEFAULT_BOARDS).flatMap((slots) => slots.map((s) => s.id)));
    for (const [label, widget] of Object.entries(KPI_WIDGET)) expect(all.has(widget), `${label} → ${widget}`).toBe(true);
  });

  it("Engenharia: ocultar Ocupação e Eficiência tira os dois números e mantém a ordem dos demais", () => {
    expect(labels(kpiItemsFor(summary(), false))).toEqual(["Cycle Time P85", "Vazão", "Eficiência de Fluxo", "Transbordo", "Ocupação"]);
    expect(labels(kpiItemsFor(summary(), false, new Set(["occupation", "flow-efficiency"])))).toEqual(["Cycle Time P85", "Vazão", "Transbordo"]);
  });

  it("Transbordo some com o gráfico de Transbordo e Qualidade", () => {
    expect(labels(kpiItemsFor(summary(), false, new Set(["quality-spillover"])))).not.toContain("Transbordo");
  });

  it("Design: Cycle Time, Vazão e WIP Aging; ocultar o WIP Aging tira só o número dele", () => {
    expect(labels(kpiItemsFor(summary(), true))).toEqual(["Cycle Time P85", "Vazão", "WIP Aging"]);
    expect(labels(kpiItemsFor(summary(), true, new Set(["wip-aging"])))).toEqual(["Cycle Time P85", "Vazão"]);
  });

  it("todos os gráficos com Big Number ocultos = nenhum Big Number (o bloco some)", () => {
    expect(kpiItemsFor(summary(), false, new Set(["cycle-time", "throughput-donuts", "flow-efficiency", "quality-spillover", "occupation"]))).toEqual([]);
  });

  it("WIP Aging do Kanban na Visão Geral não tem gráfico nessa tela: segue sempre visível", () => {
    // Squad Kanban: o quinto Big Number é o WIP Aging. Mesmo com tudo oculto na Visão Geral, ele permanece.
    const allHidden = new Set(DEFAULT_BOARDS["visao-geral"].map((s) => s.id));
    expect(labels(kpiItemsFor(summary("WIP Aging"), false, allHidden))).toEqual(["WIP Aging"]);
  });

  it("funciona com a configuração real do template Kanban e com ajuste da squad", () => {
    const cfg = mergeView(DEFAULT_TEMPLATES.kanban, { widgets: { "visao-geral": { "cycle-time": false } } });
    expect(labels(visibleKpis([kpi("Cycle Time P85"), kpi("Vazão")], hiddenWidgetsOf(cfg, "visao-geral")))).toEqual(["Vazão"]);
  });
});

describe("linha de Big Numbers se reencaixa", () => {
  it("colunas acompanham a quantidade (igual ao desenho anterior com 3 e com 5)", () => {
    expect(kpiGridClass(5)).toBe("grid-cols-2 sm:grid-cols-3 lg:grid-cols-5");
    expect(kpiGridClass(3)).toBe("grid-cols-2 sm:grid-cols-3 lg:grid-cols-3");
    expect(kpiGridClass(4)).toBe("grid-cols-2 sm:grid-cols-3 lg:grid-cols-4");
    expect(kpiGridClass(2)).toBe("grid-cols-2 sm:grid-cols-2 lg:grid-cols-2");
    expect(kpiGridClass(1)).toBe("grid-cols-1 sm:grid-cols-1 lg:grid-cols-1");
    expect(kpiGridClass(7)).toBe("grid-cols-2 sm:grid-cols-3 lg:grid-cols-6");
  });
});
