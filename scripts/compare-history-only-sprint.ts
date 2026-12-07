/**
 * Impacto de alinhar o histórico à regra "só cards da sprint (mais Design e Kaizen fora de sprint)".
 * Antes = base da época (todos os concluídos no período + os da sprint); depois = regra nova. Visão padrão de tipos.
 * Só leitura do Jira.
 *   npx tsx --env-file=.env scripts/compare-history-only-sprint.ts [slug]
 */
import { listSquads } from "../src/services/squad-registry";
import { fetchClosedSprints } from "../src/services/jira-sprints";
import { fetchCompletedIssuesWithChangelogs, fetchSprintScopedData, type JiraIssueWithChangelog } from "../src/services/jira-search";
import { fetchSprintPeriodData } from "../src/services/s3-sync-on-demand";
import { resolveWindowStartMs } from "../src/services/live-sprint-metrics";
import { doneWithinWindow } from "../src/metrics/sprint-scope";
import { calculateCycleTimeP85 } from "../src/metrics/cycle-time";
import { calculatePeriodFlowEfficiency } from "../src/metrics/flow-efficiency";
import { matchesFilter } from "../src/services/metrics-from-raw";
import { DEFAULT_ISSUE_TYPES } from "../src/services/dashboard-data";
import { getSprintNamer } from "../src/services/sprint-display";

const releaseNum = (name: string) => Number(name.match(/R\s*(\d+)/i)?.[1] ?? 0);
const stats = (items: JiraIssueWithChangelog[]) => {
  const v = items.filter((i) => matchesFilter(i.issueType, DEFAULT_ISSUE_TYPES));
  const ct = calculateCycleTimeP85(v.map((i) => ({ key: i.key, transitions: i.transitions, created: i.created })));
  const ef = calculatePeriodFlowEfficiency(v.map((i) => ({ key: i.key, transitions: i.transitions, issueType: i.issueType })));
  return { n: v.length, ct: ct.p85, ef: ef.issues.length ? Math.round(ef.efficiency) : null };
};

(async () => {
  const only = process.argv[2];
  const name = await getSprintNamer();
  let gb = 0, ga = 0;
  for (const squad of (await listSquads()).filter((s) => !only || s.slug === only)) {
    const closed = (await fetchClosedSprints(squad.boardId, 999)).filter((s) => releaseNum(s.name) >= 2).sort((a, b) => a.startDate.localeCompare(b.startDate));
    let sb = 0, sa = 0;
    console.log(`\n=== ${squad.name}`);
    for (const s of closed) {
      const end = s.completeDate || s.endDate;
      const endMs = new Date(end).getTime();
      const win = await resolveWindowStartMs(squad.boardId, s);
      const scoped = (await fetchSprintScopedData(squad.project, s.id, win, endMs, true)).completed;
      const inSprint = new Set(scoped.map((i) => i.key));
      const legacy = (await fetchCompletedIssuesWithChangelogs(squad.project, s.id, s.startDate, end)).filter((i) => !i.reopenedFromCanceled && doneWithinWindow(i.transitions, win, endMs));
      const before = [...scoped, ...legacy.filter((i) => !inSprint.has(i.key))];
      const after = (await fetchSprintPeriodData(squad, s)).completedIssues;
      const b = stats(before), a = stats(after);
      sb += b.n; sa += a.n;
      const afterKeys = new Set(after.map((i) => i.key));
      const removed = before.filter((i) => !afterKeys.has(i.key) && matchesFilter(i.issueType, DEFAULT_ISSUE_TYPES)).map((i) => i.key);
      if (b.n !== a.n || b.ct !== a.ct || b.ef !== a.ef) console.log(`  ${name(s.name, s.startDate).padEnd(15)} Vazão ${String(b.n).padStart(3)} → ${String(a.n).padStart(3)} | CT P85 ${String(b.ct ?? "—").padStart(3)} → ${String(a.ct ?? "—").padStart(3)} | Efic. ${String(b.ef ?? "—").padStart(3)} → ${String(a.ef ?? "—").padStart(3)}${removed.length ? ` | saem: ${removed.join(", ")}` : ""}`);
    }
    gb += sb; ga += sa;
    console.log(`  TOTAL ${squad.name}: Vazão ${sb} → ${sa} (${sa - sb})`);
  }
  console.log(`\nTOTAL GERAL: Vazão ${gb} → ${ga} (${ga - gb})`);
  process.exit(0);
})();
