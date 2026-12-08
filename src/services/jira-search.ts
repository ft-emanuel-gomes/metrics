import { getJiraClient } from "./jira-client";
import { getCacheManager } from "@/cache/cache-manager";
import { CACHE_TTLS, JIRA_FLAGGED_FIELD, isFlaggedValue } from "@/config/jira";
import { hashString } from "@/lib/utils";
import { completeTruncatedChangelogs, type ChangelogHistory } from "./jira-changelog";
import { countsInSprint, lastDoneAtMs, latestSprintIdOf, normalizeCanceledThenDone, pickDesignOutsideSprint } from "@/metrics/sprint-scope";

/**
 * Modelo interno de issue do Jira
 */
export interface JiraIssue {
  key: string;
  summary: string;
  issueType: string;
  status: string;
  created: string;
  resolutionDate?: string;
  /** Impedimento marcado no Jira (Flagged). Só preenchido nas buscas que pedem o campo (ex.: WIP). */
  flagged?: boolean;
}

/**
 * Resposta da API de search do Jira (nova API /search/jql)
 */
interface JiraSearchResponse {
  issues: JiraRawIssue[];
  nextPageToken?: string;
  isLast?: boolean;
  total?: number;
}

interface JiraRawIssue {
  key: string;
  fields: {
    summary: string;
    issuetype: { name: string };
    status: { name: string };
    created: string;
    resolutiondate?: string;
    /** Campos pedidos por quem chama (ex.: Flagged) */
    [field: string]: unknown;
  };
  changelog?: {
    histories: ChangelogHistory[];
    /** Quantos históricos existem (a busca devolve no máximo 40) */
    total?: number;
    maxResults?: number;
  };
}

/**
 * Executa uma JQL com paginação automática (usa nextPageToken).
 * Nova API: POST /rest/api/3/search/jql
 */
export async function searchIssues(
  jql: string,
  fields: string[] = ["summary", "status", "issuetype", "created", "resolutiondate"]
): Promise<JiraIssue[]> {
  const cache = getCacheManager();
  const cacheKey = `issues:${hashString(jql)}`;

  // Verificar cache
  const cached = cache.get<JiraIssue[]>(cacheKey);
  if (cached) return cached;

  const client = getJiraClient();
  const allIssues: JiraIssue[] = [];
  let nextPageToken: string | undefined = undefined;
  let hasMore = true;

  do {
    const body: Record<string, unknown> = {
      jql,
      fields,
      maxResults: 100,
    };
    if (nextPageToken) {
      body.nextPageToken = nextPageToken;
    }

    const response = await client.post<JiraSearchResponse>(
      "/rest/api/3/search/jql",
      body
    );

    const mapped = response.issues.map(mapRawIssue);
    allIssues.push(...mapped);

    nextPageToken = response.nextPageToken;
    hasMore = !response.isLast && !!nextPageToken;
  } while (hasMore);

  // Salvar no cache
  cache.set(cacheKey, allIssues, CACHE_TTLS.issues);

  return allIssues;
}

/**
 * Busca issues concluídas em um período (sprint ou janela temporal).
 * Aplica filtros padrão: tipos válidos, exclui cancelados.
 */
export async function fetchCompletedIssues(
  project: string,
  sprintId: number | null,
  startDate: string,
  endDate: string
): Promise<JiraIssue[]> {
  const sprintClause = sprintId ? `AND sprint = ${sprintId}` : "";

  // Jira DURING requer formato YYYY-MM-DD (sem horário)
  const start = startDate.split("T")[0];
  const end = endDate.split("T")[0];

  const jql = `
    project = "${project}"
    ${sprintClause}
    AND status CHANGED TO "Concluído" DURING ("${start}", "${end}")
    AND issuetype in (História, Story, Bug, Design, "Technical Debt", Kaizen, Task, Spike)
    AND status != Cancelado
  `.trim().replace(/\s+/g, " ");

  const issues = await searchIssues(jql);

  // Validação de status atual: manter APENAS issues com status = Concluído/Done
  return issues.filter(
    (issue) =>
      issue.status === "Concluído" ||
      issue.status === "Done" ||
      issue.status === "Closed" ||
      issue.status === "Finalizado"
  );
}

/**
 * Issue com changelog inline (otimização: elimina chamadas individuais de changelog).
 */
export interface JiraIssueWithChangelog extends JiraIssue {
  transitions: { timestamp: string; fromStatus: string; toStatus: string }[];
  /** Cancelado por engano e depois concluído (conta na última sprint em que esteve; ver sprint-scope.ts) */
  reopenedFromCanceled?: boolean;
  /** Sprint mais recente do campo Sprint do Jira */
  latestSprintId?: number;
}

/**
 * OTIMIZADO: Busca issues concluídas COM changelog inline (expand=changelog).
 * Em vez de fazer 1 request por issue para changelogs, traz tudo junto.
 * Reduz de ~45 requests para 1-2 por sprint.
 */
export async function fetchCompletedIssuesWithChangelogs(
  project: string,
  sprintId: number | null,
  startDate: string,
  endDate: string
): Promise<JiraIssueWithChangelog[]> {
  const start = startDate.split("T")[0];
  const end = endDate.split("T")[0];

  // Regra da ÉPOCA (sprints iniciadas antes de 01/12/2026, ver src/metrics/sprint-scope.ts): concluídos no período.
  // Para sprints: buscar issues concluídas na sprint (sem DURING — Sprint Report behavior)
  // Para kanban: usar DURING com as datas da janela temporal
  let jql: string;
  if (sprintId) {
    // Sprint: issues do projeto concluídas DURANTE o período da sprint
    // Não filtra por sprint association — garante que itens transbordados
    // contam na sprint onde foram concluídos (não na sprint de origem)
    jql = `
      project = "${project}"
      AND status CHANGED TO "Concluído" DURING ("${start}", "${end}")
      AND issuetype in (História, Story, Bug, Design, "Technical Debt", Kaizen, Task, Spike)
      AND status != Cancelado
    `.trim().replace(/\s+/g, " ");
  } else {
    // Kanban: issues que transitaram para Concluído dentro da janela
    jql = `
      project = "${project}"
      AND status CHANGED TO "Concluído" DURING ("${start}", "${end}")
      AND issuetype in (História, Story, Bug, Design, "Technical Debt", Kaizen, Task, Spike)
      AND status != Cancelado
    `.trim().replace(/\s+/g, " ");
  }

  return searchCompletedWithChangelogs(jql, true);
}

/** Campo Sprint do Jira (lista de sprints do card) */
const SPRINT_FIELD = process.env.JIRA_SPRINT_FIELD || "customfield_10020";
const DONE_STATUSES = new Set(["Concluído", "Done", "Closed", "Finalizado"]);

/**
 * Executa a JQL e devolve as issues com as transições de status (changelog inline; changelog completo quando o
 * inline vem truncado), já corrigidas para o card cancelado por engano e depois concluído (normalizeCanceledThenDone).
 * `onlyDone` = só status ATUAL de conclusão. `useCache` = 1h (sprint encerrada); sem cache para tempo real.
 */
async function searchWithChangelogs(jql: string, useCache: boolean, onlyDone = true): Promise<JiraIssueWithChangelog[]> {
  const cache = getCacheManager();
  const cacheKey = `issues-cl3:${onlyDone ? 1 : 0}:${hashString(jql)}`;
  const cached = useCache ? cache.get<JiraIssueWithChangelog[]>(cacheKey) : undefined;
  if (cached) return cached;

  const client = getJiraClient();
  const allIssues: JiraIssueWithChangelog[] = [];
  let nextPageToken: string | undefined = undefined;
  let hasMore = true;

  do {
    const body: Record<string, unknown> = {
      jql,
      fields: ["summary", "status", "issuetype", "created", "resolutiondate", SPRINT_FIELD],
      expand: "changelog",
      maxResults: 25,
    };
    if (nextPageToken) body.nextPageToken = nextPageToken;

    const response = await client.post<JiraSearchResponse>("/rest/api/3/search/jql", body);
    // A busca devolve no máximo 40 históricos por issue: completa os cortados antes de ler as transições
    await completeTruncatedChangelogs(response.issues.filter((r) => !onlyDone || DONE_STATUSES.has(r.fields.status.name)));

    for (const raw of response.issues) {
      const status = raw.fields.status.name;
      if (onlyDone && !DONE_STATUSES.has(status)) continue;

      // Extrair transições de status do changelog inline
      let transitions: { timestamp: string; fromStatus: string; toStatus: string }[] = [];
      for (const history of raw.changelog?.histories ?? []) {
        for (const item of history.items) {
          if (item.field === "status" && item.fromString && item.toString) {
            transitions.push({ timestamp: history.created, fromStatus: item.fromString, toStatus: item.toString });
          }
        }
      }
      transitions.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
      const fixed = DONE_STATUSES.has(status) ? normalizeCanceledThenDone(transitions) : { transitions, reopenedFromCanceled: false };

      allIssues.push({
        key: raw.key,
        summary: raw.fields.summary,
        issueType: raw.fields.issuetype.name,
        status,
        created: raw.fields.created,
        resolutionDate: raw.fields.resolutiondate || undefined,
        transitions: fixed.transitions,
        ...(fixed.reopenedFromCanceled ? { reopenedFromCanceled: true } : {}),
        latestSprintId: latestSprintIdOf(raw.fields[SPRINT_FIELD] as { id: number; startDate?: string }[] | null),
      });
    }

    nextPageToken = response.nextPageToken;
    hasMore = !response.isLast && !!nextPageToken;
  } while (hasMore);

  if (useCache) cache.set(cacheKey, allIssues, CACHE_TTLS.changelog);
  return allIssues;
}

const searchCompletedWithChangelogs = (jql: string, useCache: boolean) => searchWithChangelogs(jql, useCache, true);

/** Tipos da base do Transbordo (mesma lista de antes: fetchSpilledIssues) */
const SPILL_TYPES = new Set(["História", "Story", "Bug", "Design", "Technical Debt", "Kaizen", "Task", "Spike"]);

export interface SprintScopedData {
  /** Concluídos que contam NESTA sprint (base de Vazão, Cycle Time e Eficiência) */
  completed: JiraIssueWithChangelog[];
  /** Transbordo: cards da sprint que não foram concluídos nela (concluídos depois do encerramento também) */
  spilled: JiraIssue[];
  /** Qualidade: Bugs e Sub-bugs concluídos que contam nesta sprint */
  bugs: JiraIssue[];
  subBugs: JiraIssue[];
}

/**
 * Regra full (src/metrics/sprint-scope.ts), numa leitura do Jira por sprint:
 * - concluídos = cards QUE ESTÃO NA SPRINT, com status atual Concluído e concluídos dentro da janela
 *   [windowStartMs, endMs] (cancelado por engano e depois concluído: na última sprint em que esteve);
 * - transbordo = cards da sprint fora desse conjunto, sem os concluídos ANTES da janela (trabalho da sprint anterior);
 * - defeitos = Bugs e Sub-bugs da sprint pela mesma regra dos concluídos (cada defeito numa sprint só).
 */
export async function fetchSprintScopedData(
  project: string,
  sprintId: number,
  windowStartMs: number,
  endMs: number,
  useCache: boolean
): Promise<SprintScopedData> {
  const cardsJql = `
    project = "${project}"
    AND sprint = ${sprintId}
    AND issuetype in (História, Story, Bug, Design, "Technical Debt", Kaizen, Task, Spike)
    AND status not in (Cancelado, CANCELADO, Rejeitado, "Lista de Pendências")
  `.trim().replace(/\s+/g, " ");
  const defectsJql = `
    project = "${project}"
    AND sprint = ${sprintId}
    AND issuetype in (Bug, "Sub-bug")
    AND status not in (Cancelado, CANCELADO, Rejeitado)
  `.trim().replace(/\s+/g, " ");
  const [cards, defects] = await Promise.all([searchWithChangelogs(cardsJql, useCache, false), searchCompletedWithChangelogs(defectsJql, useCache)]);

  const counts = (i: JiraIssueWithChangelog) => DONE_STATUSES.has(i.status) && countsInSprint(i, sprintId, windowStartMs, endMs);
  const completed = cards.filter(counts);
  const doneKeys = new Set(completed.map((i) => i.key));
  const spilled = cards.filter((i) => {
    if (doneKeys.has(i.key) || !SPILL_TYPES.has(i.issueType)) return false;
    // Concluído antes da janela: trabalho da sprint anterior, não é transbordo desta
    if (DONE_STATUSES.has(i.status) && !i.reopenedFromCanceled) {
      const d = lastDoneAtMs(i.transitions);
      if (d !== null && d < windowStartMs) return false;
    }
    return true;
  });
  const done = defects.filter(counts);
  return {
    completed,
    spilled: spilled.map(toPlainIssue),
    bugs: done.filter((i) => i.issueType === "Bug").map(toPlainIssue),
    subBugs: done.filter((i) => i.issueType === "Sub-bug").map(toPlainIssue),
  };
}

function toPlainIssue(i: JiraIssueWithChangelog): JiraIssue {
  return { key: i.key, summary: i.summary, issueType: i.issueType, status: i.status, created: i.created, resolutionDate: i.resolutionDate };
}

/** Dia (YYYY-MM-DD) em Brasília de um instante, deslocado em shiftDays (o DURING do Jira trabalha por dia). */
const brtDay = (ms: number, shiftDays = 0) => new Date(ms - 3 * 3_600_000 + shiftDays * 86_400_000).toISOString().slice(0, 10);

/**
 * Design concluído fora de sprint, dentro da janela da sprint (ver pickDesignOutsideSprint). Busca por período com folga
 * de um dia em cada ponta e confere a hora exata pelo changelog. excludeKeys = cards que já contam na sprint.
 */
export async function fetchDesignOutsideSprint(
  project: string,
  windowStartMs: number,
  endMs: number,
  excludeKeys: Set<string>,
  useCache: boolean
): Promise<JiraIssueWithChangelog[]> {
  const jql = `project = "${project}" AND issuetype = Design AND status CHANGED TO "Concluído" DURING ("${brtDay(windowStartMs, -1)}", "${brtDay(endMs, 1)}") AND status != Cancelado`;
  const candidates = await searchCompletedWithChangelogs(jql, useCache);
  return pickDesignOutsideSprint(candidates, excludeKeys, windowStartMs, endMs);
}

/** Concluídos da sprint pela regra full (ver fetchSprintScopedData). */
export async function fetchSprintScopedCompleted(
  project: string,
  sprintId: number,
  windowStartMs: number,
  endMs: number,
  useCache: boolean
): Promise<JiraIssueWithChangelog[]> {
  return (await fetchSprintScopedData(project, sprintId, windowStartMs, endMs, useCache)).completed;
}
/**
 * Busca issues que NÃO foram concluídas na sprint (transbordo).
 * Base: issues comprometidas no início, excluindo adicionadas.
 */
export async function fetchSpilledIssues(
  project: string,
  sprintId: number,
  startDate: string,
  endDate: string
): Promise<JiraIssue[]> {
  // Jira DURING requer formato YYYY-MM-DD
  const start = startDate.split("T")[0];
  const end = endDate.split("T")[0];

  const jql = `
    project = "${project}"
    AND sprint = ${sprintId}
    AND issuetype in (História, Story, Bug, Design, "Technical Debt", Kaizen, Task, Spike)
    AND NOT status CHANGED TO "Concluído" DURING ("${start}", "${end}")
    AND status != Cancelado
    AND status != "Lista de Pendências"
  `.trim().replace(/\s+/g, " ");

  return searchIssues(jql);
}

/**
 * Busca subtasks de uma sprint para cálculo de ocupação.
 */
export async function fetchSubtasks(
  project: string,
  sprintId: number | null,
  startDate?: string,
  endDate?: string
): Promise<JiraIssue[]> {
  const sprintClause = sprintId ? `AND sprint = ${sprintId}` : "";
  const dateClause =
    !sprintId && startDate && endDate
      ? `AND created >= "${startDate}" AND created <= "${endDate}"`
      : "";

  const jql = `
    project = "${project}"
    AND issuetype in (Sub-task, Subtarefa, "Sub-bug")
    ${sprintClause}
    ${dateClause}
    AND status not in (Cancelado, "Lista de Pendências")
  `.trim().replace(/\s+/g, " ");

  return searchIssues(jql);
}

/**
 * Subtask com Original Estimate (para cálculo de Ocupação).
 */
export interface SubtaskWithEstimate {
  key: string;
  originalEstimateSeconds: number;
  issueType?: string;
  parentKey?: string;
  /** Status do card pai (subtask de card cancelado/rejeitado não conta na Ocupação). Ausente em dados antigos. */
  parentStatus?: string;
}

/**
 * Busca subtasks com Original Estimate para cálculo de ocupação.
 * Retorna apenas subtasks que têm originalEstimate preenchido.
 */
export async function fetchSubtasksWithEstimates(
  project: string,
  sprintId: number | null,
  startDate?: string,
  endDate?: string
): Promise<SubtaskWithEstimate[]> {
  const sprintClause = sprintId ? `AND sprint = ${sprintId}` : "";
  const dateClause =
    !sprintId && startDate && endDate
      ? `AND created >= "${startDate}" AND created <= "${endDate}"`
      : "";

  const jql = `
    project = "${project}"
    AND issuetype in (Sub-task, Subtarefa, "Sub-bug")
    ${sprintClause}
    ${dateClause}
    AND status not in (Cancelado, "Lista de Pendências")
  `.trim().replace(/\s+/g, " ");

  // Buscar com campo timetracking
  const cache = getCacheManager();
  const cacheKey = `subtask-est:${hashString(jql)}`;
  const cached = cache.get<SubtaskWithEstimate[]>(cacheKey);
  if (cached) return cached;

  const client = getJiraClient();
  const allSubtasks: SubtaskWithEstimate[] = [];
  let nextPageToken: string | undefined = undefined;
  let hasMore = true;

  do {
    const body: Record<string, unknown> = {
      jql,
      fields: ["timetracking"],
      maxResults: 100,
    };
    if (nextPageToken) body.nextPageToken = nextPageToken;

    const response = await client.post<{
      issues: { key: string; fields: { timetracking?: { originalEstimateSeconds?: number } } }[];
      nextPageToken?: string;
      isLast?: boolean;
    }>("/rest/api/3/search/jql", body);

    for (const issue of response.issues) {
      const seconds = Number(issue.fields.timetracking?.originalEstimateSeconds) || 0;
      allSubtasks.push({ key: issue.key, originalEstimateSeconds: seconds });
    }

    nextPageToken = response.nextPageToken;
    hasMore = !response.isLast && !!nextPageToken;
  } while (hasMore);

  cache.set(cacheKey, allSubtasks, CACHE_TTLS.issues);
  return allSubtasks;
}

/**
 * Busca subtasks com Original Estimate E parent key para regra de ocupação.
 * Permite agrupar subtasks por Standard Issue pai.
 */
export async function fetchSubtasksWithParent(
  project: string,
  sprintId: number | null,
  startDate?: string,
  endDate?: string
): Promise<SubtaskWithEstimate[]> {
  return fetchSubtasksWithParentWhere(project, sprintId, startDate, endDate, `status not in (Cancelado, "Lista de Pendências")`);
}

/**
 * Subtasks canceladas/rejeitadas com estimate e parent (Ocupação).
 * Regra de negócio: não contam como trabalho, mas as horas delas são descontadas da estimativa do card pai.
 */
export async function fetchCanceledSubtasksWithParent(
  project: string,
  sprintId: number | null,
  startDate?: string,
  endDate?: string
): Promise<SubtaskWithEstimate[]> {
  return fetchSubtasksWithParentWhere(project, sprintId, startDate, endDate, `status in (Cancelado, CANCELADO, Rejeitado)`);
}

async function fetchSubtasksWithParentWhere(
  project: string,
  sprintId: number | null,
  startDate: string | undefined,
  endDate: string | undefined,
  statusClause: string
): Promise<SubtaskWithEstimate[]> {
  const sprintClause = sprintId ? `AND sprint = ${sprintId}` : "";
  const dateClause =
    !sprintId && startDate && endDate
      ? `AND created >= "${startDate}" AND created <= "${endDate}"`
      : "";

  const jql = `
    project = "${project}"
    AND issuetype in (Sub-task, Subtarefa, "Sub-bug")
    ${sprintClause}
    ${dateClause}
    AND ${statusClause}
  `.trim().replace(/\s+/g, " ");

  const cache = getCacheManager();
  const cacheKey = `subtask-parent:${hashString(jql)}`;
  const cached = cache.get<SubtaskWithEstimate[]>(cacheKey);
  if (cached) return cached;

  const client = getJiraClient();
  const allSubtasks: SubtaskWithEstimate[] = [];
  let nextPageToken: string | undefined = undefined;
  let hasMore = true;

  do {
    const body: Record<string, unknown> = {
      jql,
      fields: ["timetracking", "parent", "issuetype"],
      maxResults: 100,
    };
    if (nextPageToken) body.nextPageToken = nextPageToken;

    const response = await client.post<{
      issues: {
        key: string;
        fields: {
          timetracking?: { originalEstimateSeconds?: number };
          parent?: { key?: string; fields?: { status?: { name?: string } } };
          issuetype?: { name?: string };
        };
      }[];
      nextPageToken?: string;
      isLast?: boolean;
    }>("/rest/api/3/search/jql", body);

    for (const issue of response.issues) {
      const seconds = Number(issue.fields.timetracking?.originalEstimateSeconds) || 0;
      allSubtasks.push({
        key: issue.key,
        originalEstimateSeconds: seconds,
        parentKey: issue.fields.parent?.key,
        parentStatus: issue.fields.parent?.fields?.status?.name,
        issueType: issue.fields.issuetype?.name,
      });
    }

    nextPageToken = response.nextPageToken;
    hasMore = !response.isLast && !!nextPageToken;
  } while (hasMore);

  cache.set(cacheKey, allSubtasks, CACHE_TTLS.issues);
  return allSubtasks;
}

/**
 * Busca Standard Issues (História, Bug, Task, etc.) com Original Estimate.
 * Usado para comparar com subtasks na regra de ocupação (usar o maior).
 */
export async function fetchStandardIssuesWithEstimates(
  project: string,
  sprintId: number | null,
  startDate?: string,
  endDate?: string
): Promise<SubtaskWithEstimate[]> {
  const sprintClause = sprintId ? `AND sprint = ${sprintId}` : "";
  const dateClause =
    !sprintId && startDate && endDate
      ? `AND created >= "${startDate}" AND created <= "${endDate}"`
      : "";

  const jql = `
    project = "${project}"
    AND issuetype in (História, Story, Bug, Design, "Technical Debt", Kaizen, Task, Spike)
    ${sprintClause}
    ${dateClause}
    AND status not in (Cancelado, "Lista de Pendências")
  `.trim().replace(/\s+/g, " ");

  const cache = getCacheManager();
  const cacheKey = `standard-est:${hashString(jql)}`;
  const cached = cache.get<SubtaskWithEstimate[]>(cacheKey);
  if (cached) return cached;

  const client = getJiraClient();
  const allIssues: SubtaskWithEstimate[] = [];
  let nextPageToken: string | undefined = undefined;
  let hasMore = true;

  do {
    const body: Record<string, unknown> = {
      jql,
      fields: ["timetracking", "issuetype"],
      maxResults: 100,
    };
    if (nextPageToken) body.nextPageToken = nextPageToken;

    const response = await client.post<{
      issues: { key: string; fields: { timetracking?: { originalEstimateSeconds?: number }; issuetype?: { name?: string } } }[];
      nextPageToken?: string;
      isLast?: boolean;
    }>("/rest/api/3/search/jql", body);

    for (const issue of response.issues) {
      const seconds = Number(issue.fields.timetracking?.originalEstimateSeconds) || 0;
      allIssues.push({ key: issue.key, originalEstimateSeconds: seconds, issueType: issue.fields.issuetype?.name });
    }

    nextPageToken = response.nextPageToken;
    hasMore = !response.isLast && !!nextPageToken;
  } while (hasMore);

  cache.set(cacheKey, allIssues, CACHE_TTLS.issues);
  return allIssues;
}

/**
 * Busca Bugs e Sub-bugs concluídos em um período (qualidade).
 */
export async function fetchCompletedBugs(
  project: string,
  sprintId: number | null,
  startDate: string,
  endDate: string
): Promise<{ bugs: JiraIssue[]; subBugs: JiraIssue[] }> {
  const start = startDate.split("T")[0];
  const end = endDate.split("T")[0];
  const sprintClause = sprintId ? `AND sprint = ${sprintId}` : "";

  // Bugs
  const bugJql = `
    project = "${project}" ${sprintClause}
    AND status CHANGED TO "Concluído" DURING ("${start}", "${end}")
    AND issuetype = Bug AND status = Concluído
  `.trim().replace(/\s+/g, " ");

  // Sub-bugs
  const subBugJql = `
    project = "${project}" ${sprintClause}
    AND status CHANGED TO "Concluído" DURING ("${start}", "${end}")
    AND issuetype = "Sub-bug" AND status = Concluído
  `.trim().replace(/\s+/g, " ");

  const [bugs, subBugs] = await Promise.all([
    searchIssues(bugJql),
    searchIssues(subBugJql),
  ]);

  return { bugs, subBugs };
}

/**
 * Busca issues em andamento (WIP) para squads Kanban.
 */
export async function fetchWipIssues(project: string, activeSprintId?: number): Promise<JiraIssue[]> {
  const sprintClause = activeSprintId ? `AND sprint = ${activeSprintId}` : "";
  const jql = `
    project = "${project}"
    AND status in ("To Do", "In Progress", "Design Review", "Code Review", "Test", "Waiting for Test", "Waiting for Delivery")
    AND issuetype in (História, Story, Bug, Design, "Technical Debt", Kaizen, Task, Spike)
    AND status != Cancelado
    ${sprintClause}
  `.trim().replace(/\s+/g, " ");

  // WIP não usa cache (precisa ser real-time)
  const client = getJiraClient();
  const allIssues: JiraIssue[] = [];
  let nextPageToken: string | undefined = undefined;
  let hasMore = true;

  do {
    const body: Record<string, unknown> = {
      jql,
      // Inclui o impedimento (Flagged): bolinha do WIP Aging circulada em vermelho
      fields: ["summary", "status", "issuetype", "created", "resolutiondate", JIRA_FLAGGED_FIELD],
      maxResults: 100,
    };
    if (nextPageToken) {
      body.nextPageToken = nextPageToken;
    }

    const response = await client.post<JiraSearchResponse>(
      "/rest/api/3/search/jql",
      body
    );

    allIssues.push(...response.issues.map(mapRawIssue));
    nextPageToken = response.nextPageToken;
    hasMore = !response.isLast && !!nextPageToken;
  } while (hasMore);

  return allIssues;
}

/** Tipos do WIP Upstream: standard issues, sem Kaizen e Design (regra de negócio do Computador de Bordo). */
export const UPSTREAM_ISSUE_TYPES = ["História", "Story", "Bug", "Technical Debt", "Task", "Spike"];

/**
 * Cards no Upstream (Backlog a Selecionado para Desenvolvimento), mesmo fora de sprint, com o impedimento (Flagged).
 * `statuses` = nomes exatos dos status do Upstream que existem no projeto (o JQL recusa status inexistente).
 */
export async function fetchUpstreamIssues(project: string, statuses: string[]): Promise<JiraIssue[]> {
  if (statuses.length === 0) return [];
  const quote = (s: string) => `"${s.replace(/"/g, '\\"')}"`;
  const jql = `project = "${project}" AND status in (${statuses.map(quote).join(", ")}) AND issuetype in (${UPSTREAM_ISSUE_TYPES.map(quote).join(", ")})`;
  const client = getJiraClient();
  const all: JiraIssue[] = [];
  let nextPageToken: string | undefined = undefined;
  let hasMore = true;
  do {
    const body: Record<string, unknown> = {
      jql,
      fields: ["summary", "status", "issuetype", "created", "resolutiondate", JIRA_FLAGGED_FIELD],
      maxResults: 100,
    };
    if (nextPageToken) body.nextPageToken = nextPageToken;
    const response = await client.post<JiraSearchResponse>("/rest/api/3/search/jql", body);
    all.push(...response.issues.map(mapRawIssue));
    nextPageToken = response.nextPageToken;
    hasMore = !response.isLast && !!nextPageToken;
  } while (hasMore);
  return all;
}
/**
 * Busca issues em andamento (WIP) com Original Estimate — para Agile IA.
 * Retorna key + originalEstimateSeconds das Standard Issues no fluxo.
 */
export async function fetchWipIssuesWithEstimates(
  project: string
): Promise<SubtaskWithEstimate[]> {
  const jql = `
    project = "${project}"
    AND status in ("To Do", "In Progress", "Design Review", "Code Review", "Test", "Waiting for Test", "Waiting for Delivery")
    AND issuetype in (História, Story, Bug, Design, "Technical Debt", Kaizen, Task, Spike)
    AND status != Cancelado
  `.trim().replace(/\s+/g, " ");

  const client = getJiraClient();
  const allIssues: SubtaskWithEstimate[] = [];
  let nextPageToken: string | undefined = undefined;
  let hasMore = true;

  do {
    const body: Record<string, unknown> = {
      jql,
      fields: ["timetracking", "issuetype"],
      maxResults: 100,
    };
    if (nextPageToken) body.nextPageToken = nextPageToken;

    const response = await client.post<{
      issues: { key: string; fields: { timetracking?: { originalEstimateSeconds?: number }; issuetype?: { name?: string } } }[];
      nextPageToken?: string;
      isLast?: boolean;
    }>("/rest/api/3/search/jql", body);

    for (const issue of response.issues) {
      const seconds = Number(issue.fields.timetracking?.originalEstimateSeconds) || 0;
      allIssues.push({ key: issue.key, originalEstimateSeconds: seconds, issueType: issue.fields.issuetype?.name });
    }

    nextPageToken = response.nextPageToken;
    hasMore = !response.isLast && !!nextPageToken;
  } while (hasMore);

  return allIssues;
}

/**
 * Busca Épicos R2 filtrados por squad.
 */
export async function fetchR2Epics(
  fixVersion: string,
  teamFieldValue: string
): Promise<JiraIssue[]> {
  const jql = `
    project = EP
    AND issuetype = Epic
    AND fixVersion = "${fixVersion}"
    AND "Monte Bravo Teams" = "${teamFieldValue}"
  `.trim().replace(/\s+/g, " ");

  return searchIssues(jql);
}

/**
 * Busca Features R2 filtradas por squad.
 */
export async function fetchR2Features(
  fixVersion: string,
  teamFieldValue: string
): Promise<JiraIssue[]> {
  const jql = `
    project = FT
    AND fixVersion = "${fixVersion}"
    AND "Monte Bravo Teams" = "${teamFieldValue}"
  `.trim().replace(/\s+/g, " ");

  return searchIssues(jql);
}

// --- Helpers ---

function mapRawIssue(raw: JiraRawIssue): JiraIssue {
  return {
    key: raw.key,
    summary: raw.fields.summary,
    issueType: raw.fields.issuetype.name,
    status: raw.fields.status.name,
    created: raw.fields.created,
    resolutionDate: raw.fields.resolutiondate || undefined,
    // Só quando a busca pediu o campo de impedimento (ausente = não informado)
    ...(JIRA_FLAGGED_FIELD in raw.fields ? { flagged: isFlaggedValue(raw.fields[JIRA_FLAGGED_FIELD]) } : {}),
  };
}
