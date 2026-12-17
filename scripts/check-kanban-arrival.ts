/**
 * Arrival & Throughput por mês (modo Kanban), só leitura do Jira: usa uma squad existente tratada como Kanban.
 *   node --env-file=.env node_modules/vite-node/vite-node.mjs --config vitest.config.ts scripts/check-kanban-arrival.ts assessoria
 */
import { getSquad } from "../src/services/squad-registry";
import { fetchArrivalThroughputInputs } from "../src/services/arrival-throughput";
import { buildArrivalThroughput } from "../src/metrics/arrival-throughput";
import { matchesFilter } from "../src/services/metrics-from-raw";
import { DEFAULT_ISSUE_TYPES } from "../src/services/dashboard-data";

(async () => {
  for (const slug of process.argv.slice(2)) {
    const real = await getSquad(slug);
    if (!real) continue;
    const squad = { ...real, methodology: "kanban" as const };
    const t0 = Date.now();
    const inputs = await fetchArrivalThroughputInputs(squad, (t) => matchesFilter(t, DEFAULT_ISSUE_TYPES), [...DEFAULT_ISSUE_TYPES].sort().join(","));
    console.log(`\n=== ${real.name} tratada como Kanban | ${((Date.now() - t0) / 1000).toFixed(1)}s | ${inputs.length} pontos`);
    for (const p of buildArrivalThroughput(inputs)) {
      console.log(
        `  ${p.name.padEnd(8)} ${p.state.padEnd(6)} arrival ${String(p.arrival).padStart(3)} em ${String(p.arrivalDays).padStart(5)}d = ${p.arrivalRate}/dia | throughput ${String(p.throughput).padStart(3)} em ${String(p.throughputDays).padStart(5)}d = ${p.throughputRate}/dia`
      );
    }
  }
  process.exit(0);
})();
