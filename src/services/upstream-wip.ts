/**
 * WIP Upstream (Computador de Bordo): cards de Backlog a Selecionado para Desenvolvimento, com a mesma visão do
 * WIP Aging. Regras de negócio:
 * - Todos os cards do projeto nesses status, MESMO FORA DE SPRINT; sem Kaizen e Design; segue o filtro de Tipos.
 * - Idade = dias corridos desde a ÚLTIMA entrada no Upstream (andar dentro do Upstream não zera; voltar do fluxo
 *   recomeça). Ver findUpstreamStart.
 * - Colunas = status do Upstream que existem no workflow do projeto, na ordem do quadro (Lista de Pendências fica fora).
 * Upstream muda devagar e pode ter muitos cards: cache de 10 min por projeto (changelogs inclusos).
 */
import type { SquadConfig } from "@/config/squads";
import { getJiraClient } from "./jira-client";
import { getCacheManager } from "@/cache/cache-manager";
import { fetchUpstreamIssues, type JiraIssue } from "./jira-search";
import { fetchChangelogsBatch, fetchFlaggedSinceBatch, type StatusTransition } from "./jira-changelog";
import { isUpstreamStatus, upstreamStatusRank } from "@/config/status-mapping";
import { calculateWipAging, findUpstreamStart, type WipAgingResult } from "@/metrics/wip-aging";

const CACHE_TTL_S = 600;

export interface UpstreamWipResponse {
  wip: WipAgingResult;
  /** Colunas do gráfico: status do Upstream do projeto, na ordem do quadro */
  columns: string[];
  fetchedAt: string;
}

interface CachedUpstream {
  columns: string[];
  issues: (JiraIssue & { flaggedSince?: string; transitions: StatusTransition[] })[];
  fetchedAt: string;
}

/** Status do Upstream que existem no workflow do projeto (nomes exatos do Jira), na ordem do Upstream. */
async function projectUpstreamStatuses(project: string): Promise<string[]> {
  const types = await getJiraClient().get<{ statuses: { name: string }[] }[]>(`/rest/api/3/project/${encodeURIComponent(project)}/statuses`);
  const names = new Set(types.flatMap((t) => t.statuses.map((s) => s.name)).filter(isUpstreamStatus));
  return [...names].sort((a, b) => upstreamStatusRank(a) - upstreamStatusRank(b));
}

async function loadUpstream(project: string): Promise<CachedUpstream> {
  const cache = getCacheManager();
  const key = `upstream-wip:${project}`;
  const hit = cache.get<CachedUpstream>(key);
  if (hit) return hit;
  const columns = await projectUpstreamStatuses(project);
  const issues = await fetchUpstreamIssues(project, columns);
  const [changelogs, flaggedSince] = await Promise.all([fetchChangelogsBatch(issues.map((i) => i.key)), fetchFlaggedSinceBatch(issues)]);
  const data: CachedUpstream = {
    columns,
    issues: issues.map((i) => ({ ...i, flaggedSince: flaggedSince.get(i.key), transitions: changelogs.get(i.key) || [] })),
    fetchedAt: new Date().toISOString(),
  };
  cache.set(key, data, CACHE_TTL_S);
  return data;
}

export async function fetchUpstreamWip(squad: SquadConfig, typeFilter: (type: string) => boolean): Promise<UpstreamWipResponse> {
  const { columns, issues, fetchedAt } = await loadUpstream(squad.project);
  const wip = calculateWipAging(issues.filter((i) => typeFilter(i.issueType)), new Date(), findUpstreamStart);
  return { wip, columns, fetchedAt };
}
