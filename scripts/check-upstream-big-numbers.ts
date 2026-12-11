/**
 * Big numbers do Upstream (ciclo do PM), só leitura do Jira.
 *   npx tsx --env-file=.env scripts/check-upstream-big-numbers.ts renda-fixa lifecycle
 */
import { getSquad } from "../src/services/squad-registry";
import { fetchUpstreamBigNumbers } from "../src/services/upstream-big-numbers";
import { matchesFilter } from "../src/services/metrics-from-raw";
import { DEFAULT_ISSUE_TYPES } from "../src/services/dashboard-data";

(async () => {
  for (const slug of process.argv.slice(2)) {
    const squad = await getSquad(slug);
    if (!squad) continue;
    const t0 = Date.now();
    const u = await fetchUpstreamBigNumbers(squad, (t) => matchesFilter(t, DEFAULT_ISSUE_TYPES));
    console.log(`\n=== ${squad.name} | ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    if (!u) { console.log("  sem sprint"); continue; }
    console.log(`  ${u.sprint.name} (${u.state}) | CT P85 ${u.cycleTime.p85}d (${u.cycleTime.issueCount} cards) | vazão ${u.throughput.total} ${JSON.stringify(u.throughput.byType)} | estoque ${u.stock}`);
    console.log(`  referência: ${JSON.stringify(u.reference)}`);
  }
  process.exit(0);
})();
