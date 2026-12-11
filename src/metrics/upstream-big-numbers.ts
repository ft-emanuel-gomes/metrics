/**
 * Big numbers do Upstream (Computador de Bordo, Fluxo = Upstream), regra de 11/12/2026. Funções puras.
 *
 * Mede o ciclo do Product Manager: de Business Definition até LIBERAR o card para Refinamento Técnico.
 * - Liberação = transição de uma etapa do PM (Business Definition ou Refinamento de Negócio) para Refinamento Técnico
 *   ou qualquer status mais à frente no quadro (Selecionado para Desenvolvimento, To Do, ...). Vale a ÚLTIMA.
 * - Início = primeira entrada em Business Definition (card criado nele = data de criação). Card que pulou Business
 *   Definition começa na primeira entrada em Refinamento de Negócio. Card que nunca passou pelas etapas do PM fica fora.
 * - Card que voltou para o PM (status atual = Business Definition ou Refinamento de Negócio) ou saiu do fluxo
 *   (Backlog, Lista de Pendências) depois de liberado: fica fora, como os revertidos do Downstream.
 * - Vazão = cards liberados dentro da janela da sprint (mesma janela da Vazão do Downstream). Cycle Time = os mesmos
 *   cards; dias corridos, mínimo de 1 dia; P85 = PERCENTILE.INC + CEILING.
 * - Estoque pronto = cards em Selecionado para Desenvolvimento no instante (base da próxima sprint). Cobertura pela
 *   MEDIANA da vazão do Downstream: 3 últimas concluídas + vigente após 50% dos dias (downstreamMedianThroughput).
 */
import { calculateP85 } from "./percentile";
import { CURRENT_SPRINT_MIN_ELAPSED, sprintElapsed } from "./tshirt-size";
import { median } from "./arrival-throughput";
import { CFD_COLUMNS, cfdColumnOf, statusAt, type FlowCard } from "./flow-cfd";

const DAY_MS = 86_400_000;
const idx = (status: string | null | undefined): number | null => {
  const col = cfdColumnOf(status);
  return col === null ? null : CFD_COLUMNS.indexOf(col);
};
/** Índices no quadro: 0 = Business Definition, 1 = Refinamento de Negócio, 2 = Refinamento Técnico, 3 = Selecionado */
const BD = 0;
const REF_NEGOCIO = 1;
const REF_TECNICO = 2;
const SELECTED = 3;
const isPmStage = (i: number | null) => i === BD || i === REF_NEGOCIO;
const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
const OUT_OF_FLOW = new Set(["backlog", "lista de pendencias"]);
const isOutOfFlow = (status: string) => OUT_OF_FLOW.has(norm(status));

/** Momento da ÚLTIMA liberação do PM (etapa do PM → Refinamento Técnico ou adiante); null se nunca foi liberado */
export function pmHandoffMs(card: FlowCard): number | null {
  for (let i = card.transitions.length - 1; i >= 0; i--) {
    const t = card.transitions[i];
    const to = idx(t.toStatus);
    if (isPmStage(idx(t.fromStatus)) && to !== null && to >= REF_TECNICO) return new Date(t.timestamp).getTime();
  }
  return null;
}

/** Entrada no ciclo do PM: primeira entrada em Business Definition; sem ela, a primeira em Refinamento de Negócio */
export function pmStartMs(card: FlowCard): number | null {
  const initial = card.transitions.length > 0 ? card.transitions[0].fromStatus : card.currentStatus;
  const events: { ms: number; col: number | null }[] = [
    { ms: new Date(card.created).getTime(), col: idx(initial) },
    ...card.transitions.map((t) => ({ ms: new Date(t.timestamp).getTime(), col: idx(t.toStatus) })),
  ];
  const first = (col: number) => events.find((e) => e.col === col)?.ms ?? null;
  return first(BD) ?? first(REF_NEGOCIO);
}

export interface PmHandoff {
  key: string;
  issueType: string;
  /** Dias corridos de Business Definition até a liberação (mínimo 1) */
  days: number;
  handoffAt: string;
}

/** Cards liberados pelo PM na janela [startMs, endMs], com o Cycle Time de cada um */
export function pmHandoffsInWindow(cards: FlowCard[], startMs: number, endMs: number): PmHandoff[] {
  const out: PmHandoff[] = [];
  for (const card of cards) {
    const handoff = pmHandoffMs(card);
    if (handoff === null || handoff < startMs || handoff > endMs) continue;
    // Voltou para o PM ou para o Backlog depois de liberado: não conta (status do Downstream fora do CFD continua valendo)
    if (isPmStage(idx(card.currentStatus)) || isOutOfFlow(card.currentStatus)) continue;
    const start = pmStartMs(card);
    if (start === null || start > handoff) continue;
    out.push({
      key: card.key,
      issueType: card.issueType,
      days: Math.max(1, Math.floor((handoff - start) / DAY_MS)),
      handoffAt: new Date(handoff).toISOString(),
    });
  }
  return out;
}

export interface UpstreamWindowNumbers {
  cycleTime: { p85: number | null; issueCount: number };
  throughput: { total: number; byType: { type: string; count: number }[] };
}

export function upstreamWindowNumbers(cards: FlowCard[], startMs: number, endMs: number): UpstreamWindowNumbers {
  const done = pmHandoffsInWindow(cards, startMs, endMs);
  const byType = new Map<string, number>();
  for (const d of done) byType.set(d.issueType, (byType.get(d.issueType) ?? 0) + 1);
  return {
    cycleTime: { p85: calculateP85(done.map((d) => d.days)), issueCount: done.length },
    throughput: {
      total: done.length,
      byType: [...byType.entries()].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count),
    },
  };
}

/** Estoque pronto: cards em Selecionado para Desenvolvimento no instante `ms` */
export function readyStockAt(cards: FlowCard[], ms: number): number {
  return cards.filter((c) => idx(statusAt(c, ms)) === SELECTED).length;
}

/**
 * Vazão do Downstream por sprint (MEDIANA, padrão do app: uma sprint fora da curva não distorce), base da cobertura
 * do Estoque pronto. Regra de 11/12/2026 (mesma do T-Shirt): 3 últimas sprints concluídas + a VIGENTE, que só entra
 * depois de passar de 50% dos dias corridos dela (antes disso, a vazão parcial puxaria o valor para baixo).
 */
export function downstreamMedianThroughput(
  closed: number[],
  current: { throughput: number; startDate: string; endDate: string } | null,
  now: Date = new Date()
): { median: number | null; count: number; includesCurrent: boolean } {
  const includesCurrent = current !== null && sprintElapsed(current.startDate, current.endDate, now) >= CURRENT_SPRINT_MIN_ELAPSED;
  const values = includesCurrent && current ? [...closed, current.throughput] : closed;
  if (values.length === 0) return { median: null, count: 0, includesCurrent: false };
  return { median: median(values), count: values.length, includesCurrent };
}

/** Quantas sprints o estoque cobre, pela mediana da vazão do Downstream; null sem vazão de referência */
export function stockCoverage(stock: number, sprintThroughput: number | null | undefined): number | null {
  if (!sprintThroughput || sprintThroughput <= 0) return null;
  return Math.round((stock / sprintThroughput) * 10) / 10;
}
