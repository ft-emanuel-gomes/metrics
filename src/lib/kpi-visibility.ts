/**
 * Visibilidade dos Big Numbers (regra de 18/12/2026): cada Big Number acompanha o gráfico dele. Funções puras.
 * Mapeamento em src/config/widgets.ts (KPI_WIDGET).
 */
import { KPI_WIDGET } from "@/config/widgets";
import type { KpiItem, KpiSummary } from "@/adapters/types";

/** O Big Number aparece? Some quando o gráfico dele está oculto. Sem gráfico associado, aparece sempre. */
export function isKpiVisible(label: string, hiddenWidgets?: ReadonlySet<string>): boolean {
  const widget = KPI_WIDGET[label];
  return !widget || !hiddenWidgets?.has(widget);
}

/** Mantém só os Big Numbers cujo gráfico não está oculto */
export function visibleKpis<T extends { label: string }>(items: T[], hiddenWidgets?: ReadonlySet<string>): T[] {
  return items.filter((i) => isKpiVisible(i.label, hiddenWidgets));
}

/** Colunas de cada tamanho para a linha de Big Numbers com `n` cards (classes estáticas do Tailwind) */
export function kpiGridClass(n: number): string {
  const base = ["grid-cols-1", "grid-cols-2", "grid-cols-2", "grid-cols-2", "grid-cols-2", "grid-cols-2"][Math.min(n, 6) - 1] ?? "grid-cols-2";
  const sm = ["sm:grid-cols-1", "sm:grid-cols-2", "sm:grid-cols-3", "sm:grid-cols-3", "sm:grid-cols-3", "sm:grid-cols-3"][Math.min(n, 6) - 1] ?? "sm:grid-cols-3";
  const lg = ["lg:grid-cols-1", "lg:grid-cols-2", "lg:grid-cols-3", "lg:grid-cols-4", "lg:grid-cols-5", "lg:grid-cols-6"][Math.min(n, 6) - 1] ?? "lg:grid-cols-6";
  return `${base} ${sm} ${lg}`;
}

/**
 * Big Numbers de cada visão, na ordem da tela, já sem os que acompanham um gráfico oculto.
 * Design: Cycle Time, Vazão e WIP Aging. Engenharia: Cycle Time, Vazão, Eficiência, Transbordo (ou WIP Aging no Kanban)
 * e Ocupação (o WIP Aging da Engenharia fica no Computador de Bordo, em tempo real).
 */
export function kpiItemsFor(kpis: KpiSummary, isDesignMode: boolean, hiddenWidgets?: ReadonlySet<string>): KpiItem[] {
  const all: KpiItem[] = isDesignMode
    ? [
        kpis.cycleTime,
        kpis.throughput,
        kpis.wipAging || {
          label: "WIP Aging",
          value: "0d",
          numericValue: 0,
          status: "good" as const,
          delta: "0/0 itens > 10d",
          deltaDirection: "flat" as const,
          previousValue: "Total WIP: 0",
        },
      ]
    : [kpis.cycleTime, kpis.throughput, kpis.flowEfficiency, kpis.spilloverOrWip, kpis.occupation];
  return visibleKpis(all, hiddenWidgets);
}