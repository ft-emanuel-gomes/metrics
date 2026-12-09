/**
 * Cycle Time P85 antes (início em To Do; regra de 07/12) × depois (início em Em Progresso; regra de 09/12), nas 3
 * últimas sprints encerradas e na vigente de cada squad. Só leitura (Jira + S3 local).
 *   npx tsx --env-file=.env scripts/compare-ct-em-progresso.ts [slug]
 */
import { listSquads } from "../src/services/squad-registry";
import { fetchActiveSprint, fetchClosedSprints } from "../src/services/jira-sprints";
import { fetchSprintPeriodData } from "../src/services/s3-sync-on-demand";
import { resolveWindowStartMs } from "../src/services/live-sprint-metrics";
import { fetchSprintScopedCompleted } from "../src/services/jira-search";
import { calculateCycleTimeP85 } from "../src/metrics/cycle-time";
import { calculateP85 } from "../src/metrics/percentile";
import { calendarDaysBetween } from "../src/lib/utils";
import { CYCLE_TIME_END_STATUSES, CYCLE_TIME_START_STATUSES, isPreFlowStatus } from "../src/config/status-mapping";
import { matchesFilter } from "../src/services/metrics-from-raw";
import { DEFAULT_ISSUE_TYPES } from "../src/services/dashboard-data";
import { getSprintNamer } from "../src/services/sprint-display";

type T = { timestamp: string; fromStatus: string; toStatus: string };
type I = { key: string; issueType: string; created?: string; transitions: T[] };

const isFlow = (s: string) => !isPreFlowStatus(s) && !CYCLE_TIME_END_STATUSES.has(s) && !["Cancelado", "CANCELADO", "Rejeitado"].includes(s);

/** Regra de 07/12 (em produção): início na primeira entrada no fluxo (To Do), criação como fallback. */
function oldDays(t: T[], created?: string): number | null {
  if (t.length === 0) return null;
  let end = -1;
  for (let i = t.length - 1; i >= 0; i--) if (CYCLE_TIME_END_STATUSES.has(t[i].toStatus)) { end = i; break; }
  if (end < 0) return null;
  let s: string | null = isFlow(t[0].fromStatus) ? created ?? null : null;
  for (let i = 0; i < end; i++) {
    if (isPreFlowStatus(t[i].toStatus)) s = null;
    else if (s === null && (CYCLE_TIME_START_STATUSES.has(t[i].toStatus) || isFlow(t[i].toStatus))) s = t[i].timestamp;
  }
  if (!s) s = created ?? t[0].timestamp;
  return Math.max(1, calendarDaysBetween(new Date(s), new Date(t[end].timestamp)));
}

(async () => {
  const name = await getSprintNamer();
  for (const squad of (await listSquads()).filter((s) => !process.argv[2] || s.slug === process.argv[2])) {
    console.log(`\n=== ${squad.name}`);
    const closed = (await fetchClosedSprints(squad.boardId, 3)).sort((a, b) => a.startDate.localeCompare(b.startDate));
    const rows: { label: string; items: I[] }[] = [];
    for (const s of closed) rows.push({ label: name(s.name, s.startDate), items: (await fetchSprintPeriodData(squad, s)).completedIssues as I[] });
    const active = await fetchActiveSprint(squad.boardId);
    if (active) {
      const win = await resolveWindowStartMs(squad.boardId, active);
      rows.push({ label: `${name(active.name, active.startDate)} (vigente)`, items: (await fetchSprintScopedCompleted(squad.project, active.id, win, Date.now() + 60_000, false)) as I[] });
    }
    for (const r of rows) {
      const items = r.items.filter((i) => matchesFilter(i.issueType, DEFAULT_ISSUE_TYPES));
      const od = items.map((i) => oldDays(i.transitions, i.created)).filter((d): d is number => d !== null);
      const n = calculateCycleTimeP85(items);
      console.log(`  ${r.label.padEnd(24)} CT P85 ${String(od.length ? calculateP85(od) : "—").padStart(3)} → ${String(n.p85 ?? "—").padStart(3)}d | cards ${od.length} → ${n.issueCount}`);
    }
  }
  process.exit(0);
})();
