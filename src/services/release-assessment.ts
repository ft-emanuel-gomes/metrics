/**
 * Apuração da release (aba "Apuração"): consolida as sprints concluídas da squad numa release ENCERRADA.
 * Regras em src/metrics/release-assessment.ts. Padrão: a última release encerrada; as anteriores (R2 em diante) pelo
 * seletor. Sprints da release = as concluídas da squad cuja release é a do nome (sem release no nome, a da data de
 * início), a mesma regra do filtro de sprints. Os números de cada sprint são os mesmos da Visão Geral.
 */
import type { SquadConfig } from "@/config/squads";
import { sprintReleaseShort } from "@/lib/sprint-name";
import { buildReleaseAssessment, type AssessmentSprintInput, type ReleaseAssessment } from "@/metrics/release-assessment";
import { fetchClosedSprints } from "./jira-sprints";
import { fetchProjectVersions } from "./jira-versions";
import { listReleaseOptions, type ReleaseOption } from "./release-progress";
import { loadDashboardData } from "./dashboard-data";
import { fetchBugCycleTimes } from "./bug-cycle-time";

export interface ReleaseAssessmentResponse {
  /** Releases encerradas do seletor (mais recente primeiro) */
  releases: ReleaseOption[];
  release: ReleaseOption | null;
  /** null = sem release encerrada; sprints vazias = a squad não teve sprint concluída na release */
  assessment: ReleaseAssessment | null;
}

export async function fetchReleaseAssessment(squad: SquadConfig, releaseName?: string, issueTypes?: string[]): Promise<ReleaseAssessmentResponse> {
  const releases = (await listReleaseOptions()).filter((r) => r.state === "closed");
  const release = releaseName ? releases.find((r) => r.name === releaseName) ?? null : releases[0] ?? null;
  if (!release) return { releases, release: null, assessment: null };

  const [closed, versions] = await Promise.all([fetchClosedSprints(squad.boardId, Number.MAX_SAFE_INTEGER), fetchProjectVersions("EP")]);
  const short = release.name.split(" - ")[0];
  const sprints = closed
    .filter((s) => sprintReleaseShort(s.name, s.startDate, versions) === short)
    .sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime());
  if (sprints.length === 0) return { releases, release, assessment: buildReleaseAssessment([]) };

  // Mesma montagem da Visão Geral (períodos do S3, regra atual de cada sprint), só com as sprints da release
  const data = await loadDashboardData(squad, { sprintIds: sprints.map((s) => s.id), issueTypes });
  // Cycle Time de correção por sprint (P85 de Bug, Sub-bug e dos dois); falha não derruba a apuração
  const bugCt = await fetchBugCycleTimes(data.bugsQuality).catch(() => []);
  const rows: AssessmentSprintInput[] = data.periodMetrics.map((p, i) => {
    const q = data.bugsQuality[i];
    const ct = bugCt[i];
    return {
      id: p.period.id ?? 0,
      name: p.period.shortName,
      startDate: p.period.startDate,
      endDate: p.period.endDate,
      throughput: p.throughput.total,
      cycleTimeP85: p.cycleTime.p85,
      cycleTimeDays: p.cycleTime.issues.map((x) => x.days),
      bugs: q?.bugs ?? 0,
      subBugs: q?.subBugs ?? 0,
      defectsP85: ct?.all.p85 ?? null,
      bugDays: ct?.bug.days ?? [],
      subBugDays: ct?.subBug.days ?? [],
    };
  });
  return { releases, release, assessment: buildReleaseAssessment(rows) };
}
