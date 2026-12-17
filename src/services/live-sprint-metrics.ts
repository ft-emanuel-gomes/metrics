import type { SquadConfig } from "@/config/squads";
import { getJiraClient } from "./jira-client";
import { fetchActiveSprint, fetchAllSprints, type SprintData } from "./jira-sprints";
import { getSprintNamer } from "./sprint-display";
import { completeTruncatedChangelogs, type ChangelogHistory, type StatusTransition } from "./jira-changelog";
import { fetchDesignOutsideSprint, fetchSprintScopedCompleted, type JiraIssueWithChangelog } from "./jira-search";
import { usesSprintScopedRule, windowStartFromCloses } from "@/metrics/sprint-scope";
import { calculateCycleTimeP85 } from "@/metrics/cycle-time";
import { calculateThroughput, type ThroughputPeriodResult } from "@/metrics/throughput";
import { calculatePeriodFlowEfficiency } from "@/metrics/flow-efficiency";
import { CYCLE_TIME_END_STATUSES } from "@/config/status-mapping";
import { getMetricRulesAt } from "./metric-rules";
import { monthWindowBrt } from "@/lib/month-window";

const BRT_OFFSET_MS = 3 * 3_600_000;

export interface LiveSprintMetrics {
  /** "sprint" = sprint vigente (Scrum); "window" = mês vigente (Kanban). Ausente = sprint. */
  kind?: "sprint" | "window";
  sprint: { id: number; name: string; startDate: string; endDate: string };
  /** active = sprint vigente; future = a vigente foi concluída e a próxima ainda não começou */
  state: "active" | "future";
  /** Cards concluídos na sprint até agora (vazio quando state = future) */
  cycleTime: { p85: number | null; issueCount: number };
  throughput: ThroughputPeriodResult;
  flowEfficiency: { efficiency: number | null; issueCount: number };
  asOf: string;
  /** Cards concluídos que formam a Vazão até agora (chave e tipo), ex.: para o histórico do T-Shirt */
  completed?: { key: string; issueType: string; summary?: string }[];
}

interface RawIssue {
  key: string;
  fields: { summary: string; issuetype: { name: string }; status: { name: string }; created: string; resolutiondate?: string };
  changelog?: { histories: ChangelogHistory[]; total?: number; maxResults?: number };
}

/** Data/hora no formato do JQL ("yyyy-MM-dd HH:mm"), no fuso de Brasília. */
function jqlDateTime(ms: number): string {
  return new Date(ms - BRT_OFFSET_MS).toISOString().slice(0, 16).replace("T", " ");
}

function lastDoneAt(transitions: StatusTransition[]): number | null {
  for (let i = transitions.length - 1; i >= 0; i--) {
    if (CYCLE_TIME_END_STATUSES.has(transitions[i].toStatus)) return new Date(transitions[i].timestamp).getTime();
  }
  return null;
}

/**
 * Início da janela de apuração de uma sprint (vigente ou encerrada).
 *
 * Regra de negócio: card concluído entre o fechamento de uma sprint e a abertura da seguinte não conta
 * na sprint fechada; passa a contar na que abre (ex.: concluído 12:05, sprint anterior fechada 12:02,
 * nova iniciada 12:08). Por isso a janela começa no fechamento (completeDate) da sprint anterior da
 * squad, qualquer que seja o intervalo entre elas (sem limite de horas). Sem sprint anterior: o início.
 */
export async function resolveWindowStartMs(boardId: number, active: SprintData): Promise<number> {
  const startMs = new Date(active.startDate).getTime();
  try {
    const all = await fetchAllSprints(boardId, { fresh: true });
    return windowStartFromCloses(startMs, all.filter((s) => s.state === "closed" && s.id !== active.id));
  } catch {
    // Sem a lista de sprints: mantém o comportamento anterior (início da sprint)
    return startMs;
  }
}

/**
 * Cycle Time, Vazão e Eficiência da sprint VIGENTE, em tempo real (sem cache), com as mesmas regras
 * do histórico aplicadas aos cards concluídos desde o início da janela da sprint (fechamento da
 * anterior, ver resolveWindowStartMs) até agora:
 * status atual = Concluído e última transição para Concluído depois do início da janela.
 * Sem sprint ativa: devolve a próxima sprint com state = "future" e indicadores vazios.
 */
export async function fetchLiveSprintMetrics(
  squad: SquadConfig,
  typeFilter?: (issueType: string) => boolean
): Promise<LiveSprintMetrics | null> {
  // Kanban: não há sprint; Cycle Time e Vazão valem para o mês vigente
  if (squad.methodology === "kanban") return fetchLiveWindowMetrics(squad, typeFilter);

  const empty = {
    cycleTime: { p85: null, issueCount: 0 },
    throughput: { total: 0, byType: [] } as ThroughputPeriodResult,
    flowEfficiency: { efficiency: null, issueCount: 0 },
  };

  const active = await fetchActiveSprint(squad.boardId);
  if (!active) {
    const all = await fetchAllSprints(squad.boardId, { fresh: true });
    const next = all
      .filter((s) => s.state === "future")
      .sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime())[0];
    if (!next) return null;
    return {
      sprint: { id: next.id, name: (await getSprintNamer())(next.name, next.startDate), startDate: next.startDate, endDate: next.endDate },
      state: "future",
      ...empty,
      asOf: new Date().toISOString(),
    };
  }

  const nowMs = Date.now();
  const startMs = await resolveWindowStartMs(squad.boardId, active);
  // Regras das métricas vigentes na data de início da sprint (a regra nunca altera uma sprint em andamento)
  const rules = await getMetricRulesAt(active.startDate);
  const sprintOut = { id: active.id, name: (await getSprintNamer())(active.name, active.startDate), startDate: active.startDate, endDate: active.endDate };

  // Regra full (sprints iniciadas a partir de 01/12/2026, src/metrics/sprint-scope.ts): só os cards da sprint,
  // concluídos na janela dela até agora; mesma base dos Concluídos do Burndown. Sem cache (tempo real).
  if (usesSprintScopedRule(active.startDate)) {
    const inSprint = await fetchSprintScopedCompleted(squad.project, active.id, startMs, nowMs + 60_000, false);
    // Design fora de sprint também conta (Design não é planejado em sprint)
    const design = await fetchDesignOutsideSprint(squad.project, startMs, nowMs + 60_000, new Set(inSprint.map((i) => i.key)), false);
    const scoped = [...inSprint, ...design].filter((i) => !typeFilter || typeFilter(i.issueType));
    const ct = calculateCycleTimeP85(scoped, rules);
    const eff = calculatePeriodFlowEfficiency(scoped.map((i) => ({ key: i.key, transitions: i.transitions, issueType: i.issueType })), false, rules);
    return {
      sprint: sprintOut,
      state: "active",
      cycleTime: { p85: ct.p85, issueCount: ct.issueCount },
      throughput: calculateThroughput(scoped),
      flowEfficiency: { efficiency: eff.issues.length > 0 ? eff.efficiency : null, issueCount: eff.issues.length },
      asOf: new Date().toISOString(),
      completed: scoped.map((i) => ({ key: i.key, issueType: i.issueType, summary: i.summary })),
    };
  }

  // Regra da época (sprint iniciada antes de 01/12/2026): concluídos no período, sem amarrar à sprint
  const issues = await fetchCompletedInWindow(squad.project, startMs, nowMs + 60_000, typeFilter);
  const ct = calculateCycleTimeP85(issues, rules);
  const eff = calculatePeriodFlowEfficiency(issues.map((i) => ({ key: i.key, transitions: i.transitions, issueType: i.issueType })), false, rules);
  return {
    sprint: { id: active.id, name: (await getSprintNamer())(active.name, active.startDate), startDate: active.startDate, endDate: active.endDate },
    state: "active",
    cycleTime: { p85: ct.p85, issueCount: ct.issueCount },
    throughput: calculateThroughput(issues),
    flowEfficiency: { efficiency: eff.issues.length > 0 ? eff.efficiency : null, issueCount: eff.issues.length },
    asOf: new Date().toISOString(),
    completed: issues.map((i) => ({ key: i.key, issueType: i.issueType, summary: i.summary })),
  };
}

/**
 * Cycle Time, Vazão e Eficiência do MÊS VIGENTE para squads Kanban (regra de 18/12/2026): essas métricas não dependem
 * de sprint. Janela = do dia 1 até agora (Brasília), a mesma janela mensal da Visão Geral do Kanban. As regras das
 * métricas vigentes no início do mês valem para o mês inteiro.
 */
export async function fetchLiveWindowMetrics(squad: SquadConfig, typeFilter?: (issueType: string) => boolean): Promise<LiveSprintMetrics> {
  const nowMs = Date.now();
  const win = monthWindowBrt(nowMs);
  const rules = await getMetricRulesAt(new Date(win.startMs));
  const issues = await fetchCompletedInWindow(squad.project, win.startMs, nowMs + 60_000, typeFilter);
  const ct = calculateCycleTimeP85(issues, rules);
  const eff = calculatePeriodFlowEfficiency(issues.map((i) => ({ key: i.key, transitions: i.transitions, issueType: i.issueType })), false, rules);
  return {
    kind: "window",
    sprint: { id: 0, name: win.label, startDate: win.startIso, endDate: win.endIso },
    state: "active",
    cycleTime: { p85: ct.p85, issueCount: ct.issueCount },
    throughput: calculateThroughput(issues),
    flowEfficiency: { efficiency: eff.issues.length > 0 ? eff.efficiency : null, issueCount: eff.issues.length },
    asOf: new Date().toISOString(),
    completed: issues.map((i) => ({ key: i.key, issueType: i.issueType, summary: i.summary })),
  };
}
/**
 * Cards concluídos numa janela [startMs, endMs] (regra da época e janelas mensais do Kanban): status atual = Concluído,
 * filtro de tipos e última conclusão depois do início da janela, com o histórico completo de status.
 */
export async function fetchCompletedInWindow(
  project: string,
  startMs: number,
  endMs: number,
  typeFilter?: (issueType: string) => boolean
): Promise<JiraIssueWithChangelog[]> {
  // Concluídos no período, sem amarrar a sprint
  const jql =
    `project = "${project}" ` +
    `AND status CHANGED TO "Concluído" DURING ("${jqlDateTime(startMs)}", "${jqlDateTime(endMs + 60_000)}") ` +
    `AND issuetype in (História, Story, Bug, Design, "Technical Debt", Kaizen, Task, Spike) ` +
    `AND status != Cancelado`;

  const client = getJiraClient();
  const raw: RawIssue[] = [];
  let nextPageToken: string | undefined;
  do {
    const body: Record<string, unknown> = { jql, fields: ["summary", "status", "issuetype", "created", "resolutiondate"], expand: "changelog", maxResults: 50 };
    if (nextPageToken) body.nextPageToken = nextPageToken;
    const res = await client.post<{ issues: RawIssue[]; nextPageToken?: string; isLast?: boolean }>("/rest/api/3/search/jql", body);
    raw.push(...res.issues);
    nextPageToken = res.isLast ? undefined : res.nextPageToken;
  } while (nextPageToken);
  // A busca devolve no máximo 40 históricos por issue: completa os cortados
  await completeTruncatedChangelogs(raw);

  const issues: JiraIssueWithChangelog[] = [];
  for (const r of raw) {
    // Status atual = Concluído (cards revertidos ficam fora) e filtro de tipos da tela
    if (!CYCLE_TIME_END_STATUSES.has(r.fields.status.name)) continue;
    if (typeFilter && !typeFilter(r.fields.issuetype.name)) continue;
    const histories = r.changelog?.histories ?? [];
    let transitions: StatusTransition[] = histories.flatMap((h) =>
      h.items
        .filter((i) => i.field === "status" && i.fromString && i.toString)
        .map((i) => ({ timestamp: h.created, fromStatus: i.fromString as string, toStatus: i.toString as string }))
    );
    transitions.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
    // Concluído DEPOIS do início da janela (o JQL trabalha em minutos; o changelog tem a hora exata)
    const doneAt = lastDoneAt(transitions);
    // Dentro da janela dos dois lados (mês fechado: o card concluído no instante seguinte é do mês seguinte)
    if (doneAt === null || doneAt < startMs || doneAt > endMs) continue;
    issues.push({
      key: r.key,
      summary: r.fields.summary,
      issueType: r.fields.issuetype.name,
      status: r.fields.status.name,
      created: r.fields.created,
      resolutionDate: r.fields.resolutiondate,
      transitions,
    });
  }

  return issues;
}