/**
 * Impacto do changelog completo: por squad, nas 3 últimas sprints encerradas, CT P85 e Eficiência como estão
 * gravados no S3 (changelog cortado em 40 históricos) × recalculados com o changelog completo. Só leitura.
 *   npx tsx --env-file=.env scripts/compare-changelog-fix.ts
 */
import { listSquads } from "../src/services/squad-registry";
import { fetchClosedSprints } from "../src/services/jira-sprints";
import { loadRawPeriod } from "../src/services/s3-raw-storage";
import { fetchSprintPeriodData } from "../src/services/s3-sync-on-demand";
import { calculateCycleTimeP85 } from "../src/metrics/cycle-time";
import { calculatePeriodFlowEfficiency } from "../src/metrics/flow-efficiency";
import { matchesFilter } from "../src/services/metrics-from-raw";
import { DEFAULT_ISSUE_TYPES } from "../src/services/dashboard-data";
import { getSprintNamer } from "../src/services/sprint-display";

type I = { key: string; issueType: string; transitions: { timestamp: string; fromStatus: string; toStatus: string }[] };
const stats = (items: I[]) => {
  const done = items.filter((i) => matchesFilter(i.issueType, DEFAULT_ISSUE_TYPES));
  const ct = calculateCycleTimeP85(done);
  const eff = calculatePeriodFlowEfficiency(done.map((i) => ({ key: i.key, transitions: i.transitions, issueType: i.issueType })));
  return { n: done.length, withCt: ct.issueCount, p85: ct.p85, eff: eff.efficiency };
};

(async () => {
  const name = await getSprintNamer();
  for (const squad of (await listSquads())) {
    const closed = (await fetchClosedSprints(squad.boardId, 3)).sort((a, b) => a.startDate.localeCompare(b.startDate));
    console.log(`\n=== ${squad.name}`);
    for (const s of closed) {
      const saved = await loadRawPeriod(squad.slug, `sprint-${s.id}`).catch(() => null);
      const fresh = await fetchSprintPeriodData(squad, s);
      const a = saved ? stats(saved.completedIssues as I[]) : null;
      const b = stats(fresh.completedIssues as I[]);
      const fmt = (x: ReturnType<typeof stats> | null) => (x ? `CT P85 ${x.p85 ?? "—"}d (${x.withCt}/${x.n} com CT) · Efic. ${x.eff}%` : "não gravada");
      console.log(`  ${name(s.name, s.startDate).padEnd(15)} antes: ${fmt(a).padEnd(40)} depois: ${fmt(b)}`);
    }
  }
  process.exit(0);
})();
