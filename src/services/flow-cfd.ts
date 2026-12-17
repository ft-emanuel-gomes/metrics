/**
 * Dados do CFD e do Funil do Upstream (Computador de Bordo). Regras em src/metrics/flow-cfd.ts.
 * - Cards: todos os do projeto (mesmo fora de sprint), sem Kaizen e Design, sem cancelados; status mexido desde o
 *   início da janela OU ainda num status do fluxo (Business Definition até antes de Concluído).
 * - Janela buscada = a maior entre 90 dias e "3 últimas sprints + vigente", em cache por 10 min por projeto; o
 *   período escolhido na tela (sprints, 30, 60 ou 90 dias) é recortado dela.
 */
import type { SquadConfig } from "@/config/squads";
import { getCacheManager } from "@/cache/cache-manager";
import { searchAll } from "./jira-burndown";
import { fetchClosedSprints } from "./jira-sprints";
import { UPSTREAM_ISSUE_TYPES } from "./jira-search";
import { monthsBackWindowBrt } from "@/lib/month-window";
import { brtYmd, buildCfd, buildFunnelDay, daysBetween, type CfdResult, type FlowCard, type FunnelDay } from "@/metrics/flow-cfd";

const CACHE_TTL_S = 600;
const DAY_MS = 86_400_000;
export const FLOW_PERIODS = ["sprints", "30", "60", "90"] as const;
export type FlowPeriod = (typeof FLOW_PERIODS)[number];
/** Dias do seletor do Funil (hoje e os 13 anteriores) */
export const FUNNEL_DAYS = 14;

export interface FlowResponse {
  period: FlowPeriod;
  /** Rótulo do período ("Sprint 6 - R3 até hoje", "Últimos 30 dias") */
  periodLabel: string;
  cfd: CfdResult;
  /** Funil de cada um dos últimos 14 dias, do mais recente (hoje) para o mais antigo */
  funnel: FunnelDay[];
  fetchedAt: string;
}

interface CachedFlow {
  cards: FlowCard[];
  windowStart: string;
  sprintsStart: string | null;
  sprintsLabel: string | null;
  /** Início (ISO) da sprint mais antiga das 3, para o nome "Sprint N - RN" */
  sprintsStartIso: string | null;
  fetchedAt: string;
}

const quote = (s: string) => `"${s.replace(/"/g, '\\"')}"`;

/** Cards do fluxo do projeto (com changelog), em cache de 10 min. Também usados pelos big numbers do Upstream. */
export async function loadFlow(squad: SquadConfig): Promise<CachedFlow> {
  const cache = getCacheManager();
  const key = `flow-cfd:${squad.project}`;
  const hit = cache.get<CachedFlow>(key);
  if (hit) return hit;

  // Período "3 últimas sprints + vigente": do início da mais antiga das 3 concluídas até hoje
  const closed = squad.methodology === "sprint" ? await fetchClosedSprints(squad.boardId, 3).catch(() => []) : [];
  const oldest = [...closed].sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
  const sprintsStart = oldest ? brtYmd(new Date(oldest.startDate).getTime()) : null;
  const ninety = brtYmd(Date.now() - 89 * DAY_MS);
  let windowStart = sprintsStart && sprintsStart < ninety ? sprintsStart : ninety;
  // Kanban: o Arrival & Throughput olha os 3 últimos meses fechados + o vigente; a janela cobre desde o início do 3º mês anterior
  if (squad.methodology === "kanban") {
    const start = brtYmd(monthsBackWindowBrt(Date.now(), 3).startMs);
    if (start < windowStart) windowStart = start;
  }

  const jql =
    `project = ${quote(squad.project)} AND issuetype in (${UPSTREAM_ISSUE_TYPES.map(quote).join(", ")}) ` +
    `AND status not in (Cancelado, CANCELADO, Rejeitado, "Lista de Pendências") ` +
    `AND (status changed AFTER "${windowStart}" OR status not in (Backlog, Concluído))`;
  const raw = await searchAll(jql, ["summary", "issuetype", "status", "created"], true);
  const cards: FlowCard[] = raw.map((r) => {
    const transitions = (r.changelog?.histories ?? [])
      .flatMap((h) =>
        h.items
          .filter((i) => i.field === "status" && i.fromString && i.toString)
          .map((i) => ({ timestamp: h.created, fromStatus: i.fromString as string, toStatus: i.toString as string }))
      )
      .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
    return {
      key: r.key,
      summary: r.fields.summary ?? r.key,
      issueType: r.fields.issuetype.name,
      created: r.fields.created,
      currentStatus: r.fields.status.name,
      transitions,
    };
  });
  const data: CachedFlow = {
    cards,
    windowStart,
    sprintsStart,
    sprintsLabel: oldest ? oldest.name : null,
    sprintsStartIso: oldest ? oldest.startDate : null,
    fetchedAt: new Date().toISOString(),
  };
  cache.set(key, data, CACHE_TTL_S);
  return data;
}

export async function fetchFlow(
  squad: SquadConfig,
  typeFilter: (type: string) => boolean,
  period: FlowPeriod,
  sprintNamer?: (name: string, start?: string) => string
): Promise<FlowResponse> {
  const flow = await loadFlow(squad);
  const now = Date.now();
  const cards = flow.cards.filter((c) => typeFilter(c.issueType));
  const usesSprints = period === "sprints" && flow.sprintsStart !== null;
  const start = usesSprints ? (flow.sprintsStart as string) : brtYmd(now - (Number(period === "sprints" ? 90 : period) - 1) * DAY_MS);
  const label = usesSprints
    ? `3 últimas sprints + vigente (desde ${sprintNamer && flow.sprintsLabel ? sprintNamer(flow.sprintsLabel, flow.sprintsStartIso ?? undefined) : flow.sprintsLabel})`
    : `Últimos ${period === "sprints" ? 90 : period} dias`;
  const funnelDates = daysBetween(brtYmd(now - (FUNNEL_DAYS - 1) * DAY_MS), now).reverse();
  return {
    period: usesSprints ? "sprints" : period === "sprints" ? "90" : period,
    periodLabel: label,
    cfd: buildCfd(cards, start, now),
    funnel: funnelDates.map((d) => buildFunnelDay(cards, d, now)),
    fetchedAt: flow.fetchedAt,
  };
}
