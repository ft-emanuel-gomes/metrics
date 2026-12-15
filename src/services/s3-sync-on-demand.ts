/**
 * On-demand sync: busca dados de um período específico do Jira e salva no S3.
 * Usado quando o usuário seleciona uma sprint/mês que ainda não está no S3.
 */

import type { SquadConfig } from "@/config/squads";
import {
  fetchCompletedIssuesWithChangelogs,
  fetchStandardIssuesWithEstimates,
  fetchSubtasksWithParent,
  fetchCanceledSubtasksWithParent,
  fetchCompletedBugs,
  fetchWipIssues,
  fetchR2Epics,
  fetchR2Features,
  fetchSprintScopedData,
  fetchDesignOutsideSprint,
  type JiraIssue,
  type JiraIssueWithChangelog,
} from "@/services/jira-search";
import { fetchChangelogsBatch, statusByKey, fetchFlaggedSinceBatch } from "@/services/jira-changelog";
import { fetchProjectVersions, findActiveRelease } from "@/services/jira-versions";
import { buildReleaseCalendarFields } from "@/services/release-calendar-sync";
import { getLatestSprints, type SprintData } from "@/services/jira-sprints";
import { resolveWindowStartMs } from "@/services/live-sprint-metrics";
import { correctHistoricalCompleted, usesSprintScopedRule } from "@/metrics/sprint-scope";
import { COMPLETED_RULE } from "./s3-raw-storage";
import { bordoCached } from "./bordo-cache";
import {
  saveRawPeriod,
  saveRawWip,
  saveRawR2,
  loadRawWip,
  loadRawR2,
  type RawPeriodData,
  type RawWipData,
  type RawR2Data,
} from "./s3-raw-storage";

/**
 * Cards concluídos de uma sprint encerrada (base de Vazão, Cycle Time e Eficiência), pela regra da sprint:
 * - iniciada a partir de 01/12/2026: regra full, só os cards da sprint concluídos na janela dela
 *   (fechamento da anterior até o encerramento), mesma base dos Concluídos do Burndown;
 * - iniciada antes: regra da época (concluídos no período + Design do período), para não mudar o histórico.
 */
export async function fetchSprintCompletedIssues(squad: SquadConfig, sprint: SprintData): Promise<JiraIssueWithChangelog[]> {
  return (await fetchSprintPeriodData(squad, sprint)).completedIssues;
}

/**
 * Concluídos, Transbordo e Qualidade de uma sprint encerrada, todos com a MESMA janela e as mesmas regras
 * (src/metrics/sprint-scope.ts): hora exata em Brasília, cada card e cada defeito numa sprint só, card concluído
 * depois do encerramento é transbordo, cancelado por engano e depois concluído conta na última sprint em que esteve.
 * Sprints anteriores a 01/12/2026: base da época (concluídos no período) corrigida da mesma forma.
 */
export async function fetchSprintPeriodData(
  squad: SquadConfig,
  sprint: SprintData
): Promise<{ completedIssues: JiraIssueWithChangelog[]; spilledIssues: JiraIssue[]; bugs: JiraIssue[]; subBugs: JiraIssue[] }> {
  const effectiveEndDate = sprint.completeDate || sprint.endDate;
  const endMs = new Date(effectiveEndDate).getTime();
  const windowStartMs = await resolveWindowStartMs(squad.boardId, sprint);
  const scoped = await fetchSprintScopedData(squad.project, sprint.id, windowStartMs, endMs, true);
  const completedIssues = usesSprintScopedRule(sprint.startDate)
    ? // Regra full + Design fora de sprint (Design não é planejado em sprint: conta pelo período)
      [...scoped.completed, ...(await fetchDesignOutsideSprint(squad.project, windowStartMs, endMs, new Set(scoped.completed.map((i) => i.key)), true))]
    : // Histórico: base da época corrigida (cada card só na sprint da última conclusão; ver correctHistoricalCompleted)
      correctHistoricalCompleted(await fetchLegacySprintCompleted(squad, sprint), scoped.completed, windowStartMs, endMs);
  // Transbordo: card da sprint que não está entre os concluídos que contam nela
  const doneKeys = new Set(completedIssues.map((i) => i.key));
  const spilledIssues = scoped.spilled.filter((i) => !doneKeys.has(i.key));
  return { completedIssues, spilledIssues, bugs: scoped.bugs, subBugs: scoped.subBugs };
}

/** Base da época (sprints anteriores a 01/12/2026): concluídos no período (dias) + Design do período. */
async function fetchLegacySprintCompleted(squad: SquadConfig, sprint: SprintData): Promise<JiraIssueWithChangelog[]> {
  const effectiveEndDate = sprint.completeDate || sprint.endDate;
  const completedIssues = await fetchCompletedIssuesWithChangelogs(squad.project, sprint.id, sprint.startDate, effectiveEndDate);
  // Design extras (por período)
  const designItems = await fetchCompletedIssuesWithChangelogs(squad.project, null, sprint.startDate, effectiveEndDate);
  const existingKeys = new Set(completedIssues.map((i) => i.key));
  const designExtras = designItems.filter((i) => i.issueType === "Design" && !existingKeys.has(i.key));
  return [...completedIssues, ...designExtras];
}

/**
 * Períodos de sprint gravados com a regra anterior (sem a correção de duplicatas e da janela da sprint):
 * refaz só os cards concluídos no Jira, uma vez, e grava de volta com a marca da regra.
 * Em caso de falha, devolve o período como está e tenta de novo na próxima leitura.
 */
export async function ensureCompletedRule(squad: SquadConfig, periodKey: string, raw: RawPeriodData): Promise<RawPeriodData> {
  if (raw.period.type !== "sprint" || !raw.period.id || raw.completedRule === COMPLETED_RULE) return raw;
  try {
    const sprint: SprintData = {
      id: raw.period.id,
      name: raw.period.label,
      state: "closed",
      startDate: raw.period.startDate,
      endDate: raw.period.endDate,
      completeDate: raw.period.endDate,
    };
    // Refaz concluídos, Transbordo e Qualidade (mesma regra); estimativas e Ocupação ficam como estão
    const fresh = await fetchSprintPeriodData(squad, sprint);
    const updated: RawPeriodData = { ...raw, ...fresh, completedRule: COMPLETED_RULE };
    await saveRawPeriod(squad.slug, periodKey, updated).catch(() => undefined);
    return updated;
  } catch {
    return raw;
  }
}

/**
 * Busca dados de uma sprint específica no Jira e salva no S3.
 * Retorna o RawPeriodData para uso imediato.
 */
export async function fetchAndSaveSprintPeriod(
  squad: SquadConfig,
  sprintId: number
): Promise<RawPeriodData> {
  // Buscar info da sprint para nome e datas
  const sprints = await getLatestSprints(squad.boardId, 20);
  const sprint = sprints.find((s) => s.id === sprintId);

  if (!sprint) {
    throw new Error(`Sprint ${sprintId} não encontrada no board ${squad.boardId}`);
  }

  // Usar completeDate como fim real do período
  const effectiveEndDate = sprint.completeDate || sprint.endDate;

  // Concluídos, Transbordo e Qualidade com a mesma janela e as mesmas regras
  const { completedIssues, spilledIssues, bugs, subBugs } = await fetchSprintPeriodData(squad, sprint);

  // Estimates
  const standardEstimates = await fetchStandardIssuesWithEstimates(squad.project, sprint.id);
  const subtasksWithParent = await fetchSubtasksWithParent(squad.project, sprint.id);
  const canceledSubtasks = await fetchCanceledSubtasksWithParent(squad.project, sprint.id);

  const num = sprint.name.match(/Sprint\s*(\d+)/i)?.[1] || sprint.name.match(/(\d+)/)?.[1] || String(sprint.id);

  const rawPeriod: RawPeriodData = {
    period: {
      type: "sprint",
      id: sprint.id,
      label: `Sprint ${num}`,
      shortName: `S${num}`,
      startDate: sprint.startDate,
      endDate: effectiveEndDate,
    },
    completedIssues,
    standardEstimates,
    subtasksWithParent,
    canceledSubtasks,
    spilledIssues,
    bugs,
    subBugs,
    completedRule: COMPLETED_RULE,
  };

  // Salvar no S3 para próxima vez
  await saveRawPeriod(squad.slug, `sprint-${sprint.id}`, rawPeriod);

  return rawPeriod;
}

/**
 * Busca dados de um mês específico no Jira e salva no S3.
 * Retorna o RawPeriodData para uso imediato.
 */
export async function fetchAndSaveMonthPeriod(
  squad: SquadConfig,
  monthKey: string // "YYYY-MM"
): Promise<RawPeriodData> {
  const [yearStr, monthStr] = monthKey.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr) - 1;

  const startDate = `${year}-${String(month + 1).padStart(2, "0")}-01`;
  const today = new Date().toISOString().split("T")[0];
  const lastDay = new Date(year, month + 1, 0).getDate();
  const fullEndDate = `${year}-${String(month + 1).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  const endDate = fullEndDate > today ? today : fullEndDate;

  const monthNames = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
  const monthFull = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
  const shortYear = String(year).slice(2);

  const completedIssues = await fetchCompletedIssuesWithChangelogs(
    squad.project, null, startDate, endDate
  );

  const standardEstimates = await fetchStandardIssuesWithEstimates(
    squad.project, null, startDate, endDate
  );

  const subtasksWithParent = await fetchSubtasksWithParent(
    squad.project, null, startDate, endDate
  );
  const canceledSubtasks = await fetchCanceledSubtasksWithParent(squad.project, null, startDate, endDate);

  const { bugs, subBugs } = await fetchCompletedBugs(
    squad.project, null, startDate, endDate
  );

  const rawPeriod: RawPeriodData = {
    period: {
      type: "kanban",
      label: `${monthFull[month]}/${shortYear}`,
      shortName: `${monthNames[month]}/${shortYear}`,
      startDate,
      endDate,
    },
    completedIssues,
    standardEstimates,
    subtasksWithParent,
    canceledSubtasks,
    bugs,
    subBugs,
  };

  await saveRawPeriod(squad.slug, `month-${monthKey}`, rawPeriod);

  return rawPeriod;
}

/**
 * Períodos gravados antes da regra das subtasks canceladas não têm `canceledSubtasks`: busca só esse dado no Jira
 * (uma consulta leve), completa o período e grava de volta, para a Ocupação histórica seguir a mesma regra.
 * Em caso de falha, devolve o período como está (Ocupação sem o desconto) e tenta de novo na próxima leitura.
 */
export async function ensureCanceledSubtasks(squad: SquadConfig, periodKey: string, raw: RawPeriodData): Promise<RawPeriodData> {
  if (raw.canceledSubtasks) return raw;
  try {
    const p = raw.period;
    const canceledSubtasks = p.type === "sprint" && p.id
      ? await fetchCanceledSubtasksWithParent(squad.project, p.id)
      : await fetchCanceledSubtasksWithParent(squad.project, null, p.startDate.split("T")[0], p.endDate.split("T")[0]);
    const updated: RawPeriodData = { ...raw, canceledSubtasks };
    await saveRawPeriod(squad.slug, periodKey, updated).catch(() => undefined);
    return updated;
  } catch {
    return raw;
  }
}

/**
 * WIP e R2 da squad com o cache do Computador de Bordo (10 min, agendador; "Update" ou `refresh` busca agora).
 * Antes, cada abertura da página buscava o WIP e os changelogs no Jira.
 */
export async function ensureWipAndR2(
  squad: SquadConfig,
  opts: { refresh?: boolean } = {}
): Promise<{ wipRaw: RawWipData | null; r2Raw: RawR2Data | null }> {
  return (await bordoCached(squad.slug, "wip-r2", [], () => fetchWipAndR2(squad), opts)).data;
}

/**
 * Garante que WIP e R2 existem no S3 — busca do Jira (sem cache).
 */
async function fetchWipAndR2(
  squad: SquadConfig
): Promise<{ wipRaw: RawWipData | null; r2Raw: RawR2Data | null }> {
  // WIP é buscado do Jira a cada ciclo do cache (dados mudam constantemente)
  const wipIssues = await fetchWipIssues(squad.project);
  const wipKeys = wipIssues.map((i) => i.key);
  const wipChangelogs = await fetchChangelogsBatch(wipKeys, statusByKey(wipIssues));
  const wipFlaggedSince = await fetchFlaggedSinceBatch(wipIssues);

  const wipRaw: RawWipData = {
    issues: wipIssues.map((i) => ({
      key: i.key,
      summary: i.summary,
      status: i.status,
      issueType: i.issueType,
      created: i.created,
      flagged: i.flagged,
      flaggedSince: wipFlaggedSince.get(i.key),
      transitions: wipChangelogs.get(i.key) || [],
    })),
    fetchedAt: new Date().toISOString(),
  };
  await saveRawWip(squad.slug, wipRaw);

  let r2Raw = await loadRawR2(squad.slug).catch(() => null);
  if (!r2Raw) {
    const projectVersions = await fetchProjectVersions("EP");
    const activeRelease = findActiveRelease(projectVersions);
    const activeFixVersion = activeRelease?.name || squad.r2FixVersion;
    const releaseDeadline = activeRelease?.releaseDate || "2026-07-31";
    const releaseName = activeRelease?.name.split(" - ")[0] || "Release";

    const [r2Epics, r2Features] = await Promise.all([
      fetchR2Epics(activeFixVersion, squad.teamFieldValue),
      fetchR2Features(activeFixVersion, squad.teamFieldValue),
    ]);

    const allR2Items = [...r2Epics, ...r2Features];
    const r2Changelogs = await fetchChangelogsBatch(allR2Items.map((i) => i.key), statusByKey(allR2Items));

    r2Raw = {
      epics: r2Epics,
      features: r2Features,
      r2WithChangelogs: allR2Items.map((i) => ({
        key: i.key,
        issueType: i.issueType,
        status: i.status,
        transitions: r2Changelogs.get(i.key) || [],
      })),
      releaseName,
      releaseDeadline,
      ...(await buildReleaseCalendarFields(squad, activeRelease)),
    };
    await saveRawR2(squad.slug, r2Raw);
  } else if (r2Raw.releaseSprints === undefined || r2Raw.forecastBasis === undefined) {
    // r2.json gerado antes do Calendário da Release: completa só o calendário (leve), sem refazer épicos/features
    const projectVersions = await fetchProjectVersions("EP");
    const activeRelease = findActiveRelease(projectVersions);
    const extra = await buildReleaseCalendarFields(squad, activeRelease);
    if (extra.releaseSprints !== undefined || extra.forecastBasis !== undefined) {
      r2Raw = { ...r2Raw, ...extra };
      await saveRawR2(squad.slug, r2Raw);
    }
  }

  return { wipRaw, r2Raw };
}
