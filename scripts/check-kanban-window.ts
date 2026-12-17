/**
 * Cycle Time e Vazão do mês vigente (modo Kanban), só leitura do Jira: usa uma squad existente tratada como Kanban.
 *   node --env-file=.env node_modules/vite-node/vite-node.mjs --config vitest.config.ts scripts/check-kanban-window.ts assessoria
 */
import { getSquad } from "../src/services/squad-registry";
import { fetchLiveSprintMetrics } from "../src/services/live-sprint-metrics";
import { fetchUpstreamBigNumbers } from "../src/services/upstream-big-numbers";
import { matchesFilter } from "../src/services/metrics-from-raw";
import { DEFAULT_ISSUE_TYPES } from "../src/services/dashboard-data";

(async () => {
  for (const slug of process.argv.slice(2)) {
    const real = await getSquad(slug);
    if (!real) continue;
    const squad = { ...real, methodology: "kanban" as const };
    const filter = (t: string) => matchesFilter(t, DEFAULT_ISSUE_TYPES);
    const t0 = Date.now();
    const live = await fetchLiveSprintMetrics(squad, filter);
    console.log(`\n=== ${real.name} tratada como Kanban | ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    console.log(`  janela: ${live?.sprint.name} (${live?.kind}) ${live?.sprint.startDate?.slice(0, 10)} a ${live?.sprint.endDate?.slice(0, 10)}`);
    console.log(`  CT P85 ${live?.cycleTime.p85}d (${live?.cycleTime.issueCount} cards) | vazão ${live?.throughput.total} ${JSON.stringify(live?.throughput.byType)} | eficiência ${live?.flowEfficiency.efficiency}%`);
    const up = await fetchUpstreamBigNumbers(squad, filter);
    console.log(`  upstream: ${up?.sprint.name} (${up?.kind}) | CT PM ${up?.cycleTime.p85}d (${up?.cycleTime.issueCount}) | liberados ${up?.throughput.total} | estoque ${up?.stock}`);
    console.log(`  referência (mês anterior): ${JSON.stringify(up?.reference)}`);
  }
  process.exit(0);
})();
