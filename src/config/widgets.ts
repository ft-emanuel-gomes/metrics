/**
 * Catálogo dos gráficos (widgets) de cada tela e a ordem padrão (template) de cada uma. Regra de 17/12/2026.
 *
 * Cada gráfico é um item independente, com um id estável. A tela monta a lista na ordem do template e o motor de layout
 * (src/lib/board-layout.ts) arruma os itens sem deixar buraco. Os templates por tipo de squad (Scrum e Kanban) e a
 * personalização por squad entram nesta mesma estrutura (próxima etapa).
 */
import type { WidgetSpan } from "@/lib/board-layout";

export type BoardId = "visao-geral" | "design" | "bordo-downstream" | "bordo-upstream" | "resumo-executivo";

/** Títulos dos gráficos (para as telas de configuração) */
export const WIDGET_TITLES: Record<string, string> = {
  "release-calendar": "Calendário da Release",
  kpis: "Indicadores (KPIs)",
  "cycle-time": "Cycle Time (P50 e P85)",
  "throughput-vs-cycle-time": "Vazão × Cycle Time",
  "throughput-donuts": "Vazão (por tipo)",
  occupation: "Ocupação",
  "flow-efficiency": "Eficiência de fluxo",
  spillover: "Transbordo (comprometido × concluído)",
  quality: "Qualidade (bugs e sub-bugs concluídos)",
  "bug-cycle-time": "Cycle Time de correção (bugs e sub-bugs)",
  percentiles: "Confiança de entrega (percentis)",
  forecast: "Forecast",
  "evolution-table": "Evolução",
  insights: "Insights",
  "wip-aging": "WIP Aging",
  "sprint-metrics": "Cycle Time, Vazão e Eficiência (período vigente)",
  "sprint-capacity": "Capacidade da Sprint",
  burndown: "Burndown",
  cfd: "CFD",
  "upstream-metrics": "Upstream: Cycle Time do PM, Vazão e Estoque (período vigente)",
  "upstream-wip": "WIP Upstream",
  "arrival-throughput": "Arrival & Throughput",
  "cfd-funnel": "CFD e Funil do Upstream",
  "executive-summary": "Resumo executivo",
};

export interface BoardSlot {
  id: string;
  span: WidgetSpan;
}

const h = (id: string): BoardSlot => ({ id, span: "half" });
const f = (id: string): BoardSlot => ({ id, span: "full" });

/**
 * Ordem padrão de cada tela. Cards de altura parecida ficam em pares (Eficiência com Transbordo e Qualidade;
 * Percentis com Forecast), então a linha fecha sem sobra.
 */
export const DEFAULT_BOARDS: Record<BoardId, BoardSlot[]> = {
  "visao-geral": [
    f("release-calendar"),
    f("kpis"),
    h("cycle-time"),
    h("throughput-vs-cycle-time"),
    h("throughput-donuts"),
    h("occupation"),
    h("flow-efficiency"),
    h("spillover"),
    h("quality"),
    h("bug-cycle-time"),
    h("percentiles"),
    h("forecast"),
    f("evolution-table"),
    f("insights"),
  ],
  design: [f("release-calendar"), f("kpis"), h("cycle-time"), h("throughput-donuts"), f("wip-aging"), f("insights")],
  "bordo-downstream": [f("sprint-metrics"), f("sprint-capacity"), h("wip-aging"), h("burndown"), f("cfd")],
  "bordo-upstream": [f("upstream-metrics"), h("upstream-wip"), h("arrival-throughput"), f("cfd-funnel")],
  "resumo-executivo": [f("executive-summary")],
};

// --- Abas, telas e dependência de sprint (configuração por template e por squad, 17/12/2026) ---

/** Abas configuráveis. Replanejados continua bloqueada; Design é uma opção do filtro de Tipos da Visão Geral. */
export type TabId = "visao-geral" | "bordo" | "resumo" | "apuracao";
export const TAB_IDS: TabId[] = ["visao-geral", "bordo", "resumo", "apuracao"];
export const TAB_LABEL: Record<TabId, string> = {
  "visao-geral": "Visão Geral",
  bordo: "Computador de Bordo",
  resumo: "Resumo Executivo",
  apuracao: "Apuração",
};

/** Telas de gráficos de cada aba (a Apuração tem conteúdo fixo, sem gráficos configuráveis) */
export const TAB_BOARDS: Record<TabId, BoardId[]> = {
  "visao-geral": ["visao-geral", "design"],
  bordo: ["bordo-downstream", "bordo-upstream"],
  resumo: ["resumo-executivo"],
  apuracao: [],
};
export const BOARD_IDS: BoardId[] = ["visao-geral", "design", "bordo-downstream", "bordo-upstream", "resumo-executivo"];
export const BOARD_LABEL: Record<BoardId, string> = {
  "visao-geral": "Visão Geral",
  design: "Visão Design (filtro Tipos → Design)",
  "bordo-downstream": "Computador de Bordo · Downstream",
  "bordo-upstream": "Computador de Bordo · Upstream",
  "resumo-executivo": "Resumo Executivo",
};

/**
 * Gráficos que dependem de sprint (capacidade, burndown e transbordo). Em squad Kanban ficam desligados no template, mas podem ser
 * ligados: aparecem com a mensagem de que não há dados, sem quebrar a tela.
 * Cycle Time e Vazão NÃO dependem de sprint (regra de 18/12/2026): as métricas do Computador de Bordo que os trazem
 * (sprint-metrics e upstream-metrics) valem para o mês vigente em squad Kanban e seguem ligadas no template Kanban. O
 * Arrival & Throughput também: no Kanban usa meses (arrival = cards que entram no fluxo no mês).
 */
export const SPRINT_ONLY_WIDGETS: ReadonlySet<string> = new Set(["sprint-capacity", "burndown", "spillover"]);

/**
 * Big Number de cada gráfico (Visão Geral e Design): o número acompanha o gráfico dele. Ocultar o gráfico oculta o Big
 * Number junto, e os que sobram se reencaixam na linha. A chave é o rótulo do Big Number. Big Number sem gráfico na tela
 * (ex.: WIP Aging na Visão Geral, que fica no Computador de Bordo) segue o bloco "Indicadores (KPIs)".
 */
export const KPI_WIDGET: Record<string, string> = {
  "Cycle Time P85": "cycle-time",
  "Vazão": "throughput-donuts",
  "Eficiência de Fluxo": "flow-efficiency",
  "Transbordo": "spillover",
  "Ocupação": "occupation",
  "WIP Aging": "wip-aging",
};