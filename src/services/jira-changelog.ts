import { getJiraClient } from "./jira-client";
import { getCacheManager } from "@/cache/cache-manager";
import { CACHE_TTLS } from "@/config/jira";

/**
 * Transição de status extraída do changelog de uma issue.
 */
export interface StatusTransition {
  timestamp: string; // ISO 8601
  fromStatus: string;
  toStatus: string;
}

/**
 * Resposta da API de changelog do Jira
 */
interface JiraChangelogResponse {
  startAt: number;
  maxResults: number;
  total: number;
  values: JiraChangelogEntry[];
}

interface JiraChangelogEntry {
  created: string;
  items: {
    field: string;
    fromString: string | null;
    toString: string | null;
  }[];
}

/** Histórico do changelog como o Jira devolve (inline na busca ou em /issue/{key}/changelog). */
export interface ChangelogHistory {
  created: string;
  items: { field: string; fromString?: string | null; toString?: string | null; from?: string | null; to?: string | null }[];
}

/**
 * O changelog inline da busca veio incompleto? A busca /rest/api/3/search/jql devolve no máximo 40 históricos por
 * issue (os mais recentes), com `total` = quantos existem. Card com mais de 40 alterações (de qualquer campo) perde o
 * começo do fluxo (ex.: a entrada em To Do), o que tira ou encurta o Cycle Time. Regra: completar sempre que
 * total > históricos recebidos; sem `total`, quando veio o máximo da página.
 */
export function isChangelogTruncated(cl: { histories?: unknown[]; total?: number; maxResults?: number } | null | undefined): boolean {
  const n = cl?.histories?.length ?? 0;
  if (!cl || n === 0) return false;
  if (typeof cl.total === "number") return cl.total > n;
  return typeof cl.maxResults === "number" && n >= cl.maxResults;
}

/** Cache curto do changelog completo: a sprint vigente muda a qualquer hora (tempo real com folga de 2 min). */
const FULL_HISTORY_TTL = 120;
/** Paralelismo máximo de chamadas de changelog (regra da integração Jira) */
const CHANGELOG_PARALLEL = 5;

/** Todos os históricos de uma issue (paginado, todos os campos), mais antigo primeiro. */
export async function fetchFullHistories(issueKey: string): Promise<ChangelogHistory[]> {
  const cache = getCacheManager();
  const cacheKey = `histories:${issueKey}`;
  const cached = cache.get<ChangelogHistory[]>(cacheKey);
  if (cached) return cached;
  const client = getJiraClient();
  const all: ChangelogHistory[] = [];
  let startAt = 0;
  let total = 0;
  do {
    const res = await client.get<{ startAt: number; maxResults: number; total: number; values: ChangelogHistory[] }>(
      `/rest/api/3/issue/${issueKey}/changelog`,
      { startAt: String(startAt), maxResults: "100" }
    );
    all.push(...res.values);
    total = res.total;
    if (res.values.length === 0) break;
    startAt += res.values.length;
  } while (startAt < total);
  all.sort((a, b) => new Date(a.created).getTime() - new Date(b.created).getTime());
  cache.set(cacheKey, all, FULL_HISTORY_TTL);
  return all;
}

/**
 * Completa, no próprio objeto, o changelog inline das issues que vieram com o histórico cortado
 * (isChangelogTruncated). Até 5 chamadas em paralelo. Usado por todas as buscas com expand=changelog.
 */
export async function completeTruncatedChangelogs<T extends { key: string; changelog?: { histories: ChangelogHistory[]; total?: number; maxResults?: number } }>(
  issues: T[]
): Promise<void> {
  const cut = issues.filter((i) => isChangelogTruncated(i.changelog));
  for (let i = 0; i < cut.length; i += CHANGELOG_PARALLEL) {
    await Promise.all(
      cut.slice(i, i + CHANGELOG_PARALLEL).map(async (issue) => {
        const histories = await fetchFullHistories(issue.key);
        issue.changelog = { histories, total: histories.length, maxResults: histories.length };
      })
    );
  }
}

const normStatus = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();

/**
 * O histórico em cache ainda vale para o status ATUAL do card? (regra de 15/12/2026)
 * Vale se a última transição termina no status atual; sem transições, se o status atual não mudou desde a criação
 * (não dá para saber: aceita). Ex.: AS-1202 com histórico em cache até "Selected for Development" e status atual
 * "In Progress" = histórico velho (o card mexeu depois que o cache foi gravado) → busca de novo.
 */
export function historyMatchesStatus(transitions: StatusTransition[], currentStatus: string | undefined): boolean {
  if (!currentStatus || transitions.length === 0) return true;
  return normStatus(transitions[transitions.length - 1].toStatus) === normStatus(currentStatus);
}

/**
 * Busca o changelog de uma issue e retorna apenas as transições de status.
 * Resultado em cache (CACHE_TTLS.changelog). Com `currentStatus` (status atual lido do Jira agora), o cache só é usado
 * se bater com ele; senão o histórico é buscado de novo (card que mudou de status depois de o cache ser gravado).
 */
export async function fetchChangelog(issueKey: string, currentStatus?: string): Promise<StatusTransition[]> {
  const cache = getCacheManager();
  const cacheKey = `changelog:${issueKey}`;

  // Verificar cache (descarta o histórico que não termina no status atual)
  const cached = cache.get<StatusTransition[]>(cacheKey);
  if (cached && historyMatchesStatus(cached, currentStatus)) return cached;

  const client = getJiraClient();
  const allTransitions: StatusTransition[] = [];
  let startAt = 0;
  const maxResults = 100;
  let total = 0;

  do {
    const response = await client.get<JiraChangelogResponse>(
      `/rest/api/3/issue/${issueKey}/changelog`,
      { startAt: startAt.toString(), maxResults: maxResults.toString() }
    );

    total = response.total;

    for (const entry of response.values) {
      for (const item of entry.items) {
        // Filtrar APENAS transições de campo "status"
        if (item.field === "status" && item.fromString && item.toString) {
          allTransitions.push({
            timestamp: entry.created,
            fromStatus: item.fromString,
            toStatus: item.toString,
          });
        }
      }
    }

    startAt += maxResults;
  } while (startAt < total);

  // Ordenar por timestamp (mais antigo primeiro)
  allTransitions.sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );

  // Salvar no cache
  cache.set(cacheKey, allTransitions, CACHE_TTLS.changelog);

  return allTransitions;
}

/** Cache curto: a bandeira muda a qualquer hora e o WIP é tempo real. */
const FLAGGED_CACHE_TTL = 300;

/**
 * Desde quando o card está com o impedimento (Flagged) ativo.
 * Regra de negócio: a contagem começa na ÚLTIMA vez em que a bandeira foi colocada e segue ligada até agora.
 * Se a bandeira foi tirada e recolocada, conta só a partir da recolocação. Sem bandeira ativa: null.
 */
export async function fetchFlaggedSince(issueKey: string): Promise<string | null> {
  const cache = getCacheManager();
  const cacheKey = `flagged-since:${issueKey}`;
  const cached = cache.get<{ since: string | null }>(cacheKey);
  if (cached) return cached.since;

  const client = getJiraClient();
  const events: { at: string; set: boolean }[] = [];
  let startAt = 0;
  let total = 0;
  do {
    const response = await client.get<JiraChangelogResponse>(`/rest/api/3/issue/${issueKey}/changelog`, {
      startAt: startAt.toString(),
      maxResults: "100",
    });
    total = response.total;
    for (const entry of response.values) {
      for (const item of entry.items) {
        // No changelog o campo aparece como "Flagged"; valor preenchido = bandeira colocada, vazio = removida
        if (item.field === "Flagged") events.push({ at: entry.created, set: !!item.toString && item.toString.trim() !== "" });
      }
    }
    startAt += 100;
  } while (startAt < total);

  events.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
  let since: string | null = null;
  for (const e of events) {
    if (e.set) since = since ?? e.at;
    else since = null;
  }
  cache.set(cacheKey, { since }, FLAGGED_CACHE_TTL);
  return since;
}

/** "Bloqueado desde" dos cards marcados com impedimento (chave → ISO). Cards sem bandeira não são consultados. */
export async function fetchFlaggedSinceBatch(issues: { key: string; flagged?: boolean }[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  await Promise.all(
    issues
      .filter((i) => i.flagged === true)
      .map(async (i) => {
        try {
          const since = await fetchFlaggedSince(i.key);
          if (since) out.set(i.key, since);
        } catch {
          // Sem o histórico, o card segue marcado como bloqueado, só sem o tempo
        }
      })
  );
  return out;
}

/** Mapa chave → status atual, para conferir o histórico em cache (fetchChangelogsBatch) */
export function statusByKey(items: { key: string; status?: string }[]): Map<string, string> {
  return new Map(items.filter((i) => i.status).map((i) => [i.key, i.status as string]));
}

/**
 * Busca changelogs de múltiplas issues em paralelo (respeitando o semáforo do JiraClient).
 * Retorna um Map de issueKey → transições.
 */
export async function fetchChangelogsBatch(
  issueKeys: string[],
  /** Status atual de cada card (lido agora do Jira): cache que não bate com ele é descartado */
  currentStatus?: Map<string, string>
): Promise<Map<string, StatusTransition[]>> {
  const results = new Map<string, StatusTransition[]>();

  // Executa em paralelo (JiraClient já limita a 5 simultâneas via semáforo)
  const promises = issueKeys.map(async (key) => {
    const transitions = await fetchChangelog(key, currentStatus?.get(key));
    results.set(key, transitions);
  });

  await Promise.all(promises);

  return results;
}

/**
 * Busca a data em que cada issue foi adicionada a uma sprint específica.
 * Retorna Map de issueKey → timestamp ISO (ou null se não encontrou no changelog).
 * Usado para filtrar transbordo (excluir itens adicionados mid-sprint).
 */
export async function fetchSprintAdditionDates(
  issueKeys: string[],
  sprintId: number
): Promise<Map<string, string | null>> {
  const results = new Map<string, string | null>();
  const client = getJiraClient();

  const promises = issueKeys.map(async (key) => {
    try {
      let startAt = 0;
      let foundDate: string | null = null;

      // Percorrer todo o changelog buscando campo "Sprint"
      while (true) {
        const response = await client.get<JiraChangelogResponse>(
          `/rest/api/3/issue/${key}/changelog`,
          { startAt, maxResults: 100 }
        );

        for (const entry of response.values) {
          for (const item of entry.items) {
            if (item.field === "Sprint" && item.toString) {
              // Usar regex com word boundary para evitar falso positivo (ex: ID 10 vs 100)
              const idPattern = new RegExp(`\\b${sprintId}\\b`);
              if (idPattern.test(item.toString)) {
                // Encontrou a adição a esta sprint
                foundDate = entry.created;
              }
            }
          }
        }

        if (startAt + response.maxResults >= response.total) break;
        startAt += response.maxResults;
      }

      results.set(key, foundDate);
    } catch {
      results.set(key, null);
    }
  });

  await Promise.all(promises);
  return results;
}
