/**
 * Cycle Time P85 pela regra antiga (primeira entrada em To Do) × nova (zera ao voltar para antes do fluxo, igual ao
 * WIP Aging), nas 3 últimas sprints encerradas e na vigente de cada squad. Só leitura.
 *   npx tsx --env-file=.env scripts/compare-ct-restart.ts
 */
import { listSquads } from "../src/services/squad-registry";
import { fetchActiveSprint, fetchClosedSprints } from "../src/services/jira-sprints";
import { fetchSprintPeriodData } from "../src/services/s3-sync-on-demand";
import { resolveWindowStartMs } from "../src/services/live-sprint-metrics";
import { fetchSprintScopedCompleted } from "../src/services/jira-search";
import { calculateCycleTimeP85 } from "../src/metrics/cycle-time";
import { calculateP85 } from "../src/metrics/percentile";
import { calendarDaysBetween } from "../src/lib/utils";
import { CYCLE_TIME_END_STATUSES, CYCLE_TIME_START_STATUSES } from "../src/config/status-mapping";
import { matchesFilter } from "../src/services/metrics-from-raw";
import { DEFAULT_ISSUE_TYPES } from "../src/services/dashboard-data";
import { getSprintNamer } from "../src/services/sprint-display";

type I = { key: string; issueType: string; transitions: { timestamp: string; fromStatus: string; toStatus: string }[] };
function oldP85(items: I[]): { p85: number | null; days: Map<string, number> } {
  const days = new Map<string, number>();
  for (const i of items) {
    const s = i.transitions.find((t) => CYCLE_TIME_START_STATUSES.has(t.toStatus));
    const e = [...i.transitions].reverse().find((t) => CYCLE_TIME_END_STATUSES.has(t.toStatus));
    if (s && e) days.set(i.key, Math.max(1, calendarDaysBetween(new Date(s.timestamp), new Date(e.timestamp))));
  }
  return { p85: days.size ? calculateP85([...days.values()]) : null, days };
}

(async () => {
  const name = await getSprintNamer();
  for (const squad of (await listSquads())) {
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
      const o = oldP85(items);
      const n = calculateCycleTimeP85(items);
      const changed = n.issues.filter((x) => o.days.get(x.key) !== x.days).map((x) => `${x.key} ${o.days.get(x.key)}→${x.days}d`);
      console.log(`  ${r.label.padEnd(24)} CT P85 ${String(o.p85 ?? "—").padStart(3)} → ${String(n.p85 ?? "—").padStart(3)}d${changed.length ? ` | ${changed.join(", ")}` : ""}`);
    }
  }
  process.exit(0);
})();
