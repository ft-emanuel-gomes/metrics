/**
 * Dados do Arrival & Throughput (Computador de Bordo): 3 últimas sprints concluídas, vigente e próxima.
 * Regras em src/metrics/arrival-throughput.ts.
 * - Arrival: escopo em cards do Burndown (comprometidos + adicionados); próxima = cards já planejados nela.
 * - Throughput da vigente: Vazão do Computador de Bordo (fetchLiveSprintMetrics).
 * - Throughput das concluídas: Vazão da Visão Geral, que a página já carregou (vem por props, `throughput: null` aqui).
 * Sprint concluída não muda: escopo em cache por 1h. Vigente e próxima: tempo real.
 */
import type { SquadConfig } from "@/config/squads";
import { getCacheManager } from "@/cache/cache-manager";
import { fetchActiveSprint, fetchClosedSprints, fetchOpenSprints, type SprintData } from "./jira-sprints";
import { getSprintNamer } from "./sprint-display";
import { EXCLUDED, STANDARD_TYPES, fetchSprintCardScope, searchAll } from "./jira-burndown";
import { fetchLiveSprintMetrics } from "./live-sprint-metrics";
import type { ArrivalThroughputInput } from "@/metrics/arrival-throughput";

/** Sprints concluídas no gráfico (mesmo número do histórico do T-Shirt). */
export const ARRIVAL_CLOSED_SPRINTS = 3;
const CLOSED_TTL_S = 3600;

export async function fetchArrivalThroughputInputs(
  squad: SquadConfig,
  typeFilter: (type: string) => boolean,
  typesKey: string
): Promise<ArrivalThroughputInput[]> {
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
