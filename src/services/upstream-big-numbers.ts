/**
 * Big numbers do Upstream (Computador de Bordo, Fluxo = Upstream). Regras em src/metrics/upstream-big-numbers.ts.
 * Cards = os mesmos do CFD e do WIP Upstream (todos os do projeto, sem Kaizen e Design, filtro de Tipos).
 * Janela = a mesma da Vazão do Downstream (fechamento da sprint anterior até agora). Referência = a última sprint
 * concluída, com a mesma regra (fechamento da anterior a ela até o encerramento dela).
 */
import type { SquadConfig } from "@/config/squads";
import { fetchActiveSprint, fetchAllSprints } from "./jira-sprints";
import { getSprintNamer } from "./sprint-display";
import { resolveWindowStartMs } from "./live-sprint-metrics";
import { loadFlow } from "./flow-cfd";
import { windowStartFromCloses } from "@/metrics/sprint-scope";
import { readyStockAt, upstreamWindowNumbers, type UpstreamWindowNumbers } from "@/metrics/upstream-big-numbers";
import { monthWindowBrt, previousMonthWindowBrt } from "@/lib/month-window";

export interface UpstreamBigNumbers extends UpstreamWindowNumbers {
  /** "sprint" = sprint vigente (Scrum); "window" = mês vigente (Kanban). Ausente = sprint. */
  kind?: "sprint" | "window";
  sprint: { id: number; name: string; startDate: string; endDate: string };
  /** active = sprint vigente; future = a vigente foi concluída e a próxima ainda não começou */
  state: "active" | "future";
  /** Cards em Selecionado para Desenvolvimento agora */
  stock: number;
  /** Última sprint concluída, com a mesma regra */
  reference: { name: string; cycleTimeP85: number | null; throughput: number; stock: number } | null;
  asOf: string;
}

export async function fetchUpstreamBigNumbers(
  squad: SquadConfig,
  typeFilter: (issueType: string) => boolean
): Promise<UpstreamBigNumbers | null> {
  // Kanban: não há sprint. Cycle Time do PM e Vazão (liberados) valem para o mês vigente, comparados com o mês anterior.
  if (squad.methodology === "kanban") {
    const flow = await loadFlow(squad);
    const cards = flow.cards.filter((c) => typeFilter(c.issueType));
    const nowMs = Date.now();
    const win = monthWindowBrt(nowMs);
    const prev = previousMonthWindowBrt(nowMs);
    const before = upstreamWindowNumbers(cards, prev.startMs, prev.endMs);
    return {
      kind: "window",
      sprint: { id: 0, name: win.label, startDate: win.startIso, endDate: win.endIso },
      state: "active",
      ...upstreamWindowNumbers(cards, win.startMs, nowMs),
      stock: readyStockAt(cards, nowMs),
      reference: { name: prev.label, cycleTimeP85: before.cycleTime.p85, throughput: before.throughput.total, stock: readyStockAt(cards, prev.endMs) },
      asOf: new Date().toISOString(),
    };
  }

  const [flow, active, all, namer] = await Promise.all([
    loadFlow(squad),
    fetchActiveSprint(squad.boardId),
    fetchAllSprints(squad.boardId, { fresh: true }),
    getSprintNamer(),
  ]);
  const cards = flow.cards.filter((c) => typeFilter(c.issueType));
  const nowMs = Date.now();
  const closed = all
    .filter((s) => s.state === "closed" && s.completeDate)
    .sort((a, b) => new Date(b.startDate).getTime() - new Date(a.startDate).getTime());

  // Referência: última sprint concluída (fechamento da anterior a ela até o encerramento dela)
  const last = closed[0];
  const reference = last
    ? (() => {
        const start = windowStartFromCloses(new Date(last.startDate).getTime(), closed.slice(1));
        const end = new Date(last.completeDate as string).getTime();
        const n = upstreamWindowNumbers(cards, start, end);
        return { name: namer(last.name, last.startDate), cycleTimeP85: n.cycleTime.p85, throughput: n.throughput.total, stock: readyStockAt(cards, end) };
      })()
    : null;
  const stock = readyStockAt(cards, nowMs);

  if (!active) {
    const next = all
      .filter((s) => s.state === "future")
      .sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime())[0];
    if (!next) return null;
    return {
      sprint: { id: next.id, name: namer(next.name, next.startDate), startDate: next.startDate, endDate: next.endDate },
      state: "future",
      cycleTime: { p85: null, issueCount: 0 },
      throughput: { total: 0, byType: [] },
      stock,
      reference,
      asOf: new Date().toISOString(),
    };
  }

  const startMs = await resolveWindowStartMs(squad.boardId, active);
  return {
    sprint: { id: active.id, name: namer(active.name, active.startDate), startDate: active.startDate, endDate: active.endDate },
    state: "active",
    ...upstreamWindowNumbers(cards, startMs, nowMs),
    stock,
    reference,
    asOf: new Date().toISOString(),
  };
}
