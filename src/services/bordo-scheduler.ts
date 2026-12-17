/**
 * Agendador do Computador de Bordo (regra de 10/12/2026): a cada 10 minutos atualiza, para TODAS as squads ativas,
 * os dados em tempo real na combinação padrão da tela (filtro de Tipos padrão, time todo, sprint vigente).
 * Uma squad por vez (o cliente do Jira já limita a 5 chamadas simultâneas). Começa logo depois que o app sobe.
 * Ligado em produção; no localhost só com BORDO_PREFETCH=on (desligar em produção: BORDO_PREFETCH=off).
 */
import type { SquadConfig } from "@/config/squads";
import { listSquads } from "./squad-registry";
import { BORDO_REFRESH_MS, setBordoCycle, setBordoSquadStatus } from "./bordo-cache";
import {
  bordoArrival,
  bordoBurndown,
  bordoCapacity,
  bordoExecutive,
  bordoFlow,
  bordoLive,
  bordoReleaseProgress,
  bordoUpstream,
  bordoUpstreamLive,
} from "./bordo-data";
import { ensureWipAndR2 } from "./s3-sync-on-demand";
import { DEFAULT_ISSUE_TYPES } from "./dashboard-data";

const START_DELAY_MS = 20_000;

const g = globalThis as typeof globalThis & { __bordoScheduler?: { started: boolean; running: boolean } };
const sched = (g.__bordoScheduler ??= { started: false, running: false });

export function bordoPrefetchEnabled(): boolean {
  const flag = (process.env.BORDO_PREFETCH ?? "").toLowerCase();
  if (flag === "off") return false;
  if (flag === "on") return true;
  return process.env.NODE_ENV === "production";
}

/** Atualiza tudo o que o Computador de Bordo monta ao abrir, para uma squad (combinação padrão da tela). */
export async function refreshBordoSquad(squad: SquadConfig): Promise<void> {
  const t0 = Date.now();
  setBordoSquadStatus(squad.slug, { running: true });
  const types = DEFAULT_ISSUE_TYPES;
  // Squad Kanban: Cycle Time e Vazão valem para o mês vigente; Resumo executivo, Capacidade, Burndown e Arrival &
  // Throughput dependem de sprint e não são atualizados (evita erro a cada ciclo)
  const kanban = squad.methodology === "kanban";
  const tasks: (() => Promise<unknown>)[] = [
    () => ensureWipAndR2(squad, { refresh: true }),
    ...(kanban
      ? []
      : [
          () => bordoExecutive(squad, types, { refresh: true }),
          () => bordoCapacity(squad, types, { refresh: true }),
          () => bordoBurndown(squad, types, "cards", { includePeople: false }, { refresh: true }),
          () => bordoBurndown(squad, types, "cards", { includePeople: true }, { refresh: true }),
          () => bordoArrival(squad, types, { refresh: true }),
        ]),
    () => bordoLive(squad, types, { refresh: true }),
    () => bordoUpstream(squad, types, { refresh: true }),
    () => bordoFlow(squad, types, "sprints", { refresh: true }),
    () => bordoUpstreamLive(squad, types, { refresh: true }),
    ...(kanban ? [] : [() => bordoReleaseProgress(squad, { refresh: true })]),
  ];
  const errors: string[] = [];
  // Em sequência: uma falha (ex.: squad sem sprint vigente) não impede as outras leituras
  for (const task of tasks) {
    try {
      await task();
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  setBordoSquadStatus(squad.slug, {
    running: false,
    updatedAt: new Date().toISOString(),
    durationMs: Date.now() - t0,
    error: errors.length > 0 ? errors.slice(0, 2).join(" | ") : undefined,
  });
}

async function runCycle(): Promise<void> {
  if (sched.running) return;
  sched.running = true;
  try {
    const squads = await listSquads();
    for (const squad of squads) await refreshBordoSquad(squad).catch((e) => console.error(`[bordo] ${squad.slug}:`, e));
    setBordoCycle({ lastCycleAt: new Date().toISOString() });
  } catch (e) {
    console.error("[bordo] Falha no ciclo de atualização:", e);
  } finally {
    sched.running = false;
    // Próximo ciclo 10 min depois do fim deste (o horário mostrado na tela é o real e os ciclos nunca se sobrepõem)
    setBordoCycle({ nextCycleAt: new Date(Date.now() + BORDO_REFRESH_MS).toISOString() });
    setTimeout(() => void runCycle(), BORDO_REFRESH_MS);
  }
}

/** Liga o agendador (uma vez por processo). */
export function startBordoScheduler(): void {
  if (sched.started) return;
  sched.started = true;
  const enabled = bordoPrefetchEnabled();
  setBordoCycle({ enabled });
  if (!enabled) {
    console.log("[bordo] Atualização automática desligada (BORDO_PREFETCH)");
    return;
  }
  console.log("[bordo] Atualização automática do Computador de Bordo a cada 10 min");
  setBordoCycle({ nextCycleAt: new Date(Date.now() + START_DELAY_MS).toISOString() });
  setTimeout(() => void runCycle(), START_DELAY_MS);
}
