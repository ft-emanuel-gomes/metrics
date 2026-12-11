/**
 * Leituras do Computador de Bordo com o cache de 10 min (bordo-cache.ts). Usadas pelas rotas (tela) e pelo
 * agendador (bordo-scheduler.ts), com a MESMA chave e o MESMO cálculo. `refresh` = busca no Jira agora e grava.
 */
import type { SquadConfig } from "@/config/squads";
import { bordoCached, typesKey } from "./bordo-cache";
import { fetchSprintExecutive } from "./sprint-executive";
import { fetchLiveSprintMetrics } from "./live-sprint-metrics";
import { fetchSprintCapacity } from "./sprint-capacity";
import { fetchArrivalThroughputInputs } from "./arrival-throughput";
import { fetchUpstreamWip } from "./upstream-wip";
import { fetchFlow, type FlowPeriod } from "./flow-cfd";
import { fetchUpstreamBigNumbers } from "./upstream-big-numbers";
import { getReleaseProgress, listReleaseOptions } from "./release-progress";
import { fetchSprintBurndown, type BurndownMode } from "./jira-burndown";
import { getSprintNamer } from "./sprint-display";
import { matchesFilter } from "./metrics-from-raw";
import { DEFAULT_ISSUE_TYPES } from "./dashboard-data";

type Opt = { refresh?: boolean };
const withDefault = (types?: string[] | null) => (types && types.length > 0 ? types : DEFAULT_ISSUE_TYPES);
const filterOf = (types: string[]) => (t: string) => matchesFilter(t, types);

/** Resumo executivo (sem filtro = todos os tipos, como a rota sempre fez) */
export function bordoExecutive(squad: SquadConfig, types: string[] | undefined, o: Opt = {}) {
  const f = types && types.length > 0 ? filterOf(types) : undefined;
  return bordoCached(squad.slug, "executive", [typesKey(types)], () => fetchSprintExecutive(squad, f), o);
}

export function bordoLive(squad: SquadConfig, types: string[] | undefined, o: Opt = {}) {
  const t = withDefault(types);
  return bordoCached(squad.slug, "live", [typesKey(t)], () => fetchLiveSprintMetrics(squad, filterOf(t)), o);
}

/** Big numbers do Upstream (ciclo do PM: Business Definition até a liberação para Refinamento Técnico) */
export function bordoUpstreamLive(squad: SquadConfig, types: string[] | undefined, o: Opt = {}) {
  const t = withDefault(types);
  return bordoCached(squad.slug, "upstream-live", [typesKey(t)], () => fetchUpstreamBigNumbers(squad, filterOf(t)), o);
}

export function bordoCapacity(squad: SquadConfig, types: string[] | undefined, o: Opt = {}) {
  const t = withDefault(types);
  return bordoCached(squad.slug, "capacity", [typesKey(t)], () => fetchSprintCapacity(squad, filterOf(t)), o);
}

export function bordoArrival(squad: SquadConfig, types: string[] | undefined, o: Opt = {}) {
  const t = withDefault(types);
  return bordoCached(squad.slug, "arrival", [typesKey(t)], () => fetchArrivalThroughputInputs(squad, filterOf(t), [...t].sort().join(",")), o);
}

export function bordoUpstream(squad: SquadConfig, types: string[] | undefined, o: Opt = {}) {
  const t = withDefault(types);
  return bordoCached(squad.slug, "upstream", [typesKey(t)], () => fetchUpstreamWip(squad, filterOf(t)), o);
}

export function bordoFlow(squad: SquadConfig, types: string[] | undefined, period: FlowPeriod, o: Opt = {}) {
  const t = withDefault(types);
  return bordoCached(
    squad.slug,
    "flow",
    [typesKey(t), period],
    async () => {
      const namer = await getSprintNamer();
      return fetchFlow(squad, filterOf(t), period, (n, s) => namer(n, s ?? new Date().toISOString()));
    },
    o
  );
}

/** Progresso da release VIGENTE (as encerradas são snapshot no S3 e não passam por aqui) */
export function bordoReleaseProgress(squad: SquadConfig, o: Opt = {}) {
  return bordoCached(
    squad.slug,
    "release-progress",
    ["vigente"],
    async () => {
      const releases = await listReleaseOptions();
      const target = releases.find((r) => r.state === "active") ?? releases[0];
      return { releases, progress: target ? await getReleaseProgress(squad, target.name) : null };
    },
    o
  );
}

/** Burndown da sprint vigente (time todo ou colaborador, cards ou horas); a encerrada também fica em cache */
export function bordoBurndown(
  squad: SquadConfig,
  types: string[] | undefined,
  mode: BurndownMode,
  opts: { person?: string; includePeople: boolean; sprintId?: number },
  o: Opt = {}
) {
  const f = types && types.length > 0 ? filterOf(types) : undefined;
  return bordoCached(
    squad.slug,
    "burndown",
    [typesKey(types), mode, opts.person ?? "*", opts.includePeople ? "1" : "0", String(opts.sprintId ?? "vigente")],
    () => fetchSprintBurndown(squad, f, mode, opts),
    o
  );
}
