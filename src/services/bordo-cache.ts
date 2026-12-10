/**
 * Cache do Computador de Bordo (regra de 10/12/2026): os dados "em tempo real" de cada squad são atualizados no
 * servidor a cada 10 minutos (agendador em bordo-scheduler.ts) e a tela lê o que já está pronto, abrindo na hora.
 * - Chave = rota + squad + parâmetros (filtro de Tipos, modo...). Combinações fora do padrão são buscadas na primeira
 *   vez e ficam em cache também.
 * - Validade de 15 min (folga sobre o ciclo de 10 min). Buscas simultâneas da mesma chave compartilham a mesma ida ao Jira.
 * - "Update" na tela ou alteração de capacidade/integrantes: refaz/invalida só a squad.
 * Estado no globalThis (cada rota do Next pode carregar uma cópia deste módulo).
 */

export const BORDO_REFRESH_MS = 10 * 60 * 1000;
const TTL_MS = 15 * 60 * 1000;

interface Entry {
  data: unknown;
  updatedAt: string;
  ts: number;
}

export interface BordoSquadStatus {
  updatedAt?: string;
  durationMs?: number;
  error?: string;
  /** Atualização manual ("Update") em andamento */
  running?: boolean;
}

interface BordoState {
  entries: Map<string, Entry>;
  inflight: Map<string, Promise<Entry>>;
  /** Último ciclo automático e o próximo */
  lastCycleAt?: string;
  nextCycleAt?: string;
  enabled: boolean;
  squads: Map<string, BordoSquadStatus>;
}

const g = globalThis as typeof globalThis & { __bordoCache?: BordoState };
const state: BordoState = (g.__bordoCache ??= { entries: new Map(), inflight: new Map(), enabled: false, squads: new Map() });

/** Filtro de Tipos normalizado para a chave ("*" = sem filtro) */
export function typesKey(types?: string[] | null): string {
  return types && types.length > 0 ? [...types].sort().join(",") : "*";
}

const keyOf = (route: string, slug: string, parts: string[]) => `${slug}|${route}|${parts.join("|")}`;

/**
 * Lê do cache ou calcula. `refresh` = ignora o cache e grava o novo valor (agendador e "Update").
 * Erro no cálculo não apaga o valor anterior.
 */
export async function bordoCached<T>(
  slug: string,
  route: string,
  parts: string[],
  compute: () => Promise<T>,
  opts: { refresh?: boolean } = {}
): Promise<{ data: T; updatedAt: string }> {
  const key = keyOf(route, slug, parts);
  const hit = state.entries.get(key);
  if (!opts.refresh && hit && Date.now() - hit.ts < TTL_MS) return { data: hit.data as T, updatedAt: hit.updatedAt };
  const running = state.inflight.get(key);
  if (running) {
    const e = await running;
    return { data: e.data as T, updatedAt: e.updatedAt };
  }
  const p = (async () => {
    const data = await compute();
    const entry: Entry = { data, updatedAt: new Date().toISOString(), ts: Date.now() };
    state.entries.set(key, entry);
    return entry;
  })();
  state.inflight.set(key, p);
  try {
    const e = await p;
    return { data: e.data as T, updatedAt: e.updatedAt };
  } finally {
    state.inflight.delete(key);
  }
}

/** Descarta o cache da squad (ex.: capacidade ou integrantes alterados): a próxima leitura busca de novo. */
export function invalidateBordo(slug: string): void {
  for (const k of [...state.entries.keys()]) if (k.startsWith(`${slug}|`)) state.entries.delete(k);
}

export function setBordoSquadStatus(slug: string, status: BordoSquadStatus): void {
  state.squads.set(slug, { ...state.squads.get(slug), ...status });
}

export function setBordoCycle(info: { lastCycleAt?: string; nextCycleAt?: string; enabled?: boolean }): void {
  if (info.lastCycleAt !== undefined) state.lastCycleAt = info.lastCycleAt;
  if (info.nextCycleAt !== undefined) state.nextCycleAt = info.nextCycleAt;
  if (info.enabled !== undefined) state.enabled = info.enabled;
}

/** Situação da atualização da squad (barra do Computador de Bordo) */
export function getBordoStatus(slug: string): { enabled: boolean; lastCycleAt?: string; nextCycleAt?: string; squad: BordoSquadStatus } {
  return { enabled: state.enabled, lastCycleAt: state.lastCycleAt, nextCycleAt: state.nextCycleAt, squad: state.squads.get(slug) ?? {} };
}
