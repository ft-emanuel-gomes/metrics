/**
 * Dados do Arrival & Throughput (Computador de Bordo): 3 últimas sprints concluídas, vigente e próxima.
 * Regras em src/metrics/arrival-throughput.ts.
 * - Arrival: escopo em cards do Burndown (comprometidos + adicionados); próxima = cards já planejados nela.
 * - Throughput da vigente: Vazão do Computador de Bordo (fetchLiveSprintMetrics).
 * - Throughput das concluídas: Vazão da Visão Geral, que a página já carregou (vem por props, `throughput: null` aqui).
 * Sprint concluída não muda: escopo em cache por 1h. Vigente e próxima: tempo real.
 *
 * Squad Kanban (regra de 18/12/2026): não há sprint; usa os 3 últimos MESES fechados + o mês vigente (janelas mensais
 * do Kanban). Arrival = cards que ENTRARAM NO FLUXO no mês (de Business Definition em diante, a mesma conta do CFD);
 * Throughput = concluídos no mês pela regra da Vazão. No mês vigente as duas taxas usam os dias corridos até agora.
 */
import type { SquadConfig } from "@/config/squads";
import { getCacheManager } from "@/cache/cache-manager";
import { fetchActiveSprint, fetchClosedSprints, fetchOpenSprints, type SprintData } from "./jira-sprints";
import { getSprintNamer } from "./sprint-display";
import { EXCLUDED, STANDARD_TYPES, fetchSprintCardScope, searchAll } from "./jira-burndown";
import { fetchCompletedInWindow, fetchLiveSprintMetrics } from "./live-sprint-metrics";
import { loadFlow } from "./flow-cfd";
import { flowEntryMs } from "@/metrics/flow-cfd";
import { monthWindowBrt, monthsBackWindowBrt } from "@/lib/month-window";
import type { ArrivalThroughputInput } from "@/metrics/arrival-throughput";

/** Sprints concluídas no gráfico (mesmo número do histórico do T-Shirt). */
export const ARRIVAL_CLOSED_SPRINTS = 3;
const CLOSED_TTL_S = 3600;

export async function fetchArrivalThroughputInputs(
  squad: SquadConfig,
  typeFilter: (type: string) => boolean,
  typesKey: string
): Promise<ArrivalThroughputInput[]> {
  if (squad.methodology === "kanban") return fetchKanbanArrivalInputs(squad, typeFilter, typesKey);
  if (squad.methodology !== "sprint") return [];
  const [closed, active, open, namer] = await Promise.all([
    fetchClosedSprints(squad.boardId, ARRIVAL_CLOSED_SPRINTS).catch(() => [] as SprintData[]),
    fetchActiveSprint(squad.boardId),
    fetchOpenSprints(squad.boardId).catch(() => ({ active: null, next: null })),
    getSprintNamer(),
  ]);
  const cache = getCacheManager();

  const closedInputs = await Promise.all(
    closed.map(async (s): Promise<ArrivalThroughputInput> => {
      const key = `arrival:${squad.slug}:${s.id}:${typesKey}`;
      let scope = cache.get<{ committed: number; added: number }>(key);
      if (!scope) {
        scope = await fetchSprintCardScope(squad, s, typeFilter);
        cache.set(key, scope, CLOSED_TTL_S);
      }
      return {
        id: s.id,
        name: namer(s.name, s.startDate),
        state: "closed",
        startDate: s.startDate,
        endDate: s.completeDate || s.endDate,
        arrival: scope.committed + scope.added,
        throughput: null,
      };
    })
  );

  const inputs: ArrivalThroughputInput[] = [...closedInputs];
  if (active) {
    const [scope, live] = await Promise.all([fetchSprintCardScope(squad, active, typeFilter), fetchLiveSprintMetrics(squad, typeFilter)]);
    inputs.push({
      id: active.id,
      name: namer(active.name, active.startDate),
      state: "active",
      startDate: active.startDate,
      endDate: active.endDate,
      arrival: scope.committed + scope.added,
      throughput: live?.state === "active" ? live.throughput.total : null,
    });
  }

  const next = open.next;
  if (next) {
    const raw = await searchAll(
      `project = "${squad.project}" AND sprint = ${next.id} AND issuetype in ${STANDARD_TYPES} AND ${EXCLUDED}`,
      ["issuetype"],
      false
    );
    inputs.push({
      id: next.id,
      name: namer(next.name, next.startDate),
      state: "future",
      startDate: next.startDate,
      endDate: next.endDate,
      arrival: raw.filter((r) => typeFilter(r.fields.issuetype.name)).length,
      throughput: null,
    });
  }
  return inputs;
}

/** Arrival & Throughput de squad Kanban: 3 meses fechados + o mês vigente (ver o cabeçalho do arquivo). */
async function fetchKanbanArrivalInputs(
  squad: SquadConfig,
  typeFilter: (type: string) => boolean,
  typesKey: string
): Promise<ArrivalThroughputInput[]> {
  const nowMs = Date.now();
  const current = monthWindowBrt(nowMs);
  const closedMonths = [3, 2, 1].map((n) => monthsBackWindowBrt(nowMs, n));
  const cache = getCacheManager();

  const flow = await loadFlow(squad);
  const cards = flow.cards.filter((c) => typeFilter(c.issueType));
  // Cards que entraram no fluxo (de Business Definition em diante) dentro da janela (no mês vigente, até agora)
  const arrivalIn = (startMs: number, endMs: number) =>
    cards.filter((c) => {
      const e = flowEntryMs(c);
      return e !== null && e >= startMs && e <= Math.min(endMs, nowMs);
    }).length;

  const closedInputs = await Promise.all(
    closedMonths.map(async (w): Promise<ArrivalThroughputInput> => {
      // Mês fechado não muda: Vazão em cache por 1h (a busca traz o histórico de status dos cards)
      const key = `arrival-kanban:${squad.slug}:${w.id}:${typesKey}`;
      let throughput = cache.get<number>(key);
      if (throughput === undefined || throughput === null) {
        throughput = (await fetchCompletedInWindow(squad.project, w.startMs, w.endMs, typeFilter)).length;
        cache.set(key, throughput, CLOSED_TTL_S);
      }
      return { id: w.id, name: w.shortLabel, state: "closed", startDate: w.startIso, endDate: w.endIso, arrival: arrivalIn(w.startMs, w.endMs), throughput };
    })
  );

  const live = await fetchLiveSprintMetrics(squad, typeFilter);
  return [
    ...closedInputs,
    {
      id: current.id,
      name: current.shortLabel,
      state: "active",
      startDate: current.startIso,
      endDate: current.endIso,
      arrival: arrivalIn(current.startMs, current.endMs),
      throughput: live?.throughput.total ?? null,
      arrivalToDate: true,
    },
  ];
}