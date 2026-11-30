import { JiraNotFoundError, getJiraClient } from "./jira-client";
import { getCacheManager } from "@/cache/cache-manager";
import { CACHE_TTLS } from "@/config/jira";

/**
 * Modelo interno de sprint
 */
export interface SprintData {
  id: number;
  name: string;
  state: "closed" | "active" | "future";
  startDate: string; // ISO 8601
  endDate: string; // ISO 8601
  completeDate?: string; // ISO 8601
}

/**
 * Resposta da API Agile para sprints
 */
interface JiraSprintsResponse {
  maxResults: number;
  startAt: number;
  isLast: boolean;
  values: JiraRawSprint[];
}

interface JiraRawSprint {
  id: number;
  name: string;
  state: string;
  startDate?: string;
  endDate?: string;
  completeDate?: string;
  /** Board em que a sprint foi criada */
  originBoardId?: number;
}

/** Projeto de um board; "gone" = o board não existe mais (ou a conta de serviço não o enxerga). */
async function boardProject(boardId: number): Promise<{ project: string | null; gone: boolean }> {
  const cache = getCacheManager();
  const key = `board-project:${boardId}`;
  const hit = cache.get<{ project: string | null; gone: boolean }>(key);
  if (hit) return hit;
  let value: { project: string | null; gone: boolean };
  try {
    const b = await getJiraClient().get<{ location?: { projectKey?: string } }>(`/rest/agile/1.0/board/${boardId}`);
    value = { project: b.location?.projectKey ?? null, gone: false };
  } catch (error) {
    // Só "não existe" (404) vai para o cache; falha passageira do Jira não decide nada (tenta de novo depois)
    if (!(error instanceof JiraNotFoundError)) return { project: null, gone: true };
    value = { project: null, gone: true };
  }
  cache.set(key, value, CACHE_TTLS.boards);
  return value;
}

/**
 * Só as sprints da PRÓPRIA squad (regra de negócio): o Jira lista no board as sprints de outros boards que tiveram
 * cards do projeto (ex.: cards migrados de RF para SF trazem as sprints de RF para o board de Fundos). Essas não contam.
 * Conta a sprint criada no board da squad ou em outro board do MESMO projeto. Board de origem que não existe mais
 * (board antigo apagado, ex.: R1 de CS, R2/R3 de ED) continua contando, para não perder o histórico.
 */
async function keepOwnSprints<T extends { originBoardId?: number }>(boardId: number, sprints: T[]): Promise<T[]> {
  const foreign = [...new Set(sprints.map((s) => s.originBoardId).filter((id): id is number => !!id && id !== boardId))];
  if (foreign.length === 0) return sprints;
  const own = await boardProject(boardId);
  // Sem saber o projeto do board da squad, não dá para decidir: mantém tudo (comportamento anterior)
  if (!own.project) return sprints;
  const origins = new Map(await Promise.all(foreign.map(async (id) => [id, await boardProject(id)] as const)));
  return sprints.filter((s) => {
    if (!s.originBoardId || s.originBoardId === boardId) return true;
    const o = origins.get(s.originBoardId);
    return !o || o.gone || o.project === own.project;
  });
}

/**
 * Busca sprints concluídas de um board.
 * Retorna ordenadas por data de conclusão (mais recente primeiro).
 * Resultado cacheado por 6 horas.
 *
 * @param boardId - ID do board no Jira
 * @param limit - Quantidade máxima de sprints a retornar (default: 10)
 */
export async function fetchClosedSprints(
  boardId: number,
  limit: number = 10
): Promise<SprintData[]> {
  const cache = getCacheManager();
  const cacheKey = `sprints:${boardId}`;

  // Verificar cache
  const cached = cache.get<SprintData[]>(cacheKey);
  if (cached) return cached.slice(0, limit);

  const client = getJiraClient();
  const rawClosed: JiraRawSprint[] = [];
  let startAt = 0;
  let isLast = false;

  do {
    const response = await client.get<JiraSprintsResponse>(
      `/rest/agile/1.0/board/${boardId}/sprint`,
      { state: "closed", startAt, maxResults: 50 }
    );

    isLast = response.isLast;
    rawClosed.push(...response.values);
    startAt += 50;
  } while (!isLast);

  // Só as sprints da própria squad (sprints de outro projeto que aparecem no board não contam)
  const allSprints: SprintData[] = [];
  for (const raw of await keepOwnSprints(boardId, rawClosed)) {
    if (raw.state === "closed" && raw.startDate && raw.endDate) {
      allSprints.push({
        id: raw.id,
        name: raw.name,
        state: "closed",
        startDate: raw.startDate,
        endDate: raw.endDate,
        completeDate: raw.completeDate,
      });
    }
  }

  // Ordenar por data de conclusão (mais recente primeiro)
  allSprints.sort((a, b) => {
    const dateA = new Date(a.completeDate || a.endDate).getTime();
    const dateB = new Date(b.completeDate || b.endDate).getTime();
    return dateB - dateA;
  });

  // Salvar no cache
  cache.set(cacheKey, allSprints, CACHE_TTLS.sprints);

  return allSprints.slice(0, limit);
}

/**
 * Busca TODAS as sprints do board (closed, active e future) que tenham datas.
 * Usado pelo Calendário da Release. Cacheado junto com os demais dados de sprint.
 */
export async function fetchAllSprints(boardId: number, options: { fresh?: boolean } = {}): Promise<SprintData[]> {
  const cache = getCacheManager();
  const cacheKey = `sprints-all:${boardId}`;
  // fresh = ignora o cache (o calendário precisa do estado atual da sprint no Jira)
  const cached = options.fresh ? undefined : cache.get<SprintData[]>(cacheKey);
  if (cached) return cached;

  const client = getJiraClient();
  const rawAll: JiraRawSprint[] = [];
  let startAt = 0;
  let isLast = false;

  do {
    const response = await client.get<JiraSprintsResponse>(
      `/rest/agile/1.0/board/${boardId}/sprint`,
      { state: "active,closed,future", startAt, maxResults: 50 }
    );
    isLast = response.isLast;
    rawAll.push(...response.values);
    startAt += 50;
  } while (!isLast);

  // Só as sprints da própria squad (sprints de outro projeto que aparecem no board não contam)
  const all: SprintData[] = [];
  for (const raw of await keepOwnSprints(boardId, rawAll)) {
    if (!raw.startDate || !raw.endDate) continue;
    all.push({
      id: raw.id,
      name: raw.name,
      state: raw.state as SprintData["state"],
      startDate: raw.startDate,
      endDate: raw.endDate,
      completeDate: raw.completeDate,
    });
  }

  cache.set(cacheKey, all, CACHE_TTLS.sprints);
  return all;
}

/**
 * Busca a sprint ativa de um board.
 * Retorna null se nenhuma sprint ativa.
 */
export async function fetchActiveSprint(boardId: number): Promise<SprintData | null> {
  const client = getJiraClient();

  try {
    const response = await client.get<JiraSprintsResponse>(
      `/rest/agile/1.0/board/${boardId}/sprint`,
      { state: "active", maxResults: 50 }
    );

    // Sprint ativa de outro projeto (aparece no board por cards migrados) não é a vigente da squad
    const raw = (await keepOwnSprints(boardId, response.values))[0];
    if (!raw) return null;
    return {
      id: raw.id,
      name: raw.name,
      state: "active",
      startDate: raw.startDate || new Date().toISOString(),
      endDate: raw.endDate || new Date().toISOString(),
      completeDate: raw.completeDate,
    };
  } catch {
    return null;
  }
}

/**
 * Busca as últimas N sprints concluídas para uma squad.
 * Converte para o formato Period usado nos adapters.
 */
export async function getLatestSprints(
  boardId: number,
  count: number = 3
): Promise<SprintData[]> {
  const sprints = await fetchClosedSprints(boardId, count);
  // Inverter para ter ordem cronológica (antiga → recente)
  return sprints.reverse();
}

/**
 * Sprint ainda aberta no Jira (ativa ou futura), cujas datas podem não existir (sprint em planejamento).
 */
export interface OpenSprint {
  id: number;
  name: string;
  state: "active" | "future";
  startDate?: string;
  endDate?: string;
}

/** Ordem da próxima sprint: início mais cedo; sem datas (em planejamento), a de menor id (criada primeiro). */
function byStartThenId(a: OpenSprint, b: OpenSprint): number {
  const sa = a.startDate ? new Date(a.startDate).getTime() : Number.POSITIVE_INFINITY;
  const sb = b.startDate ? new Date(b.startDate).getTime() : Number.POSITIVE_INFINITY;
  return sa !== sb ? sa - sb : a.id - b.id;
}

/**
 * Sprints abertas do board, numa única leitura do Jira (sem cache):
 * - active: a VIGENTE (ou null);
 * - next: a PRÓXIMA, a futura de início mais cedo (pode não ter datas). Existe com ou sem vigente.
 * Lança erro se o Jira falhar (quem chama decide o fallback).
 */
export async function fetchOpenSprints(boardId: number): Promise<{ active: OpenSprint | null; next: OpenSprint | null }> {
  const client = getJiraClient();
  const open: OpenSprint[] = [];
  let startAt = 0;
  let isLast = false;
  do {
    const response = await client.get<JiraSprintsResponse>(
      `/rest/agile/1.0/board/${boardId}/sprint`,
      { state: "active,future", startAt, maxResults: 50 }
    );
    isLast = response.isLast;
    // Só as sprints da própria squad (sprints de outro projeto que aparecem no board não contam)
    for (const raw of await keepOwnSprints(boardId, response.values)) {
      if (raw.state !== "active" && raw.state !== "future") continue;
      open.push({ id: raw.id, name: raw.name, state: raw.state, startDate: raw.startDate, endDate: raw.endDate });
    }
    startAt += 50;
  } while (!isLast);
  return {
    active: open.find((s) => s.state === "active") ?? null,
    next: open.filter((s) => s.state === "future").sort(byStartThenId)[0] ?? null,
  };
}

/**
 * Sprint "corrente" da Capacidade da Sprint (barra do Computador de Bordo): a VIGENTE; sem vigente
 * (a anterior foi encerrada), a PRÓXIMA. Retorna null se não houver nenhuma ou se o Jira falhar.
 * A edição da capacidade vale para a vigente E para a próxima (ver isEditable em capacity-resolver.ts).
 */
export async function fetchEditableSprint(boardId: number): Promise<OpenSprint | null> {
  try {
    const { active, next } = await fetchOpenSprints(boardId);
    return active ?? next;
  } catch {
    return null;
  }
}

/**
 * PRÓXIMA sprint do board (Backlog estimado e ajuste antecipado da capacidade): a futura de início mais cedo,
 * com ou sem vigente. Retorna null se não houver sprint futura ou se o Jira falhar.
 */
export async function fetchNextSprint(boardId: number): Promise<OpenSprint | null> {
  try {
    return (await fetchOpenSprints(boardId)).next;
  } catch {
    return null;
  }
}