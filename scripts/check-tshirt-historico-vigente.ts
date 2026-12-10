/**
 * Histórico do T-Shirt com a sprint vigente (só leitura do Jira; períodos que faltarem no S3 local são gravados).
 *   npx tsx --env-file=.env scripts/check-tshirt-historico-vigente.ts lifecycle custodia
 */
import { getSquad } from "../src/services/squad-registry";
import { fetchSizeHistory } from "../src/services/tshirt-sizing";
import { matchesFilter } from "../src/services/metrics-from-raw";
import { DEFAULT_ISSUE_TYPES } from "../src/services/dashboard-data";

(async () => {
  for (const slug of process.argv.slice(2)) {
    const squad = await getSquad(slug);
    if (!squad) continue;
    const h = await fetchSizeHistory(squad, (t) => matchesFilter(t, DEFAULT_ISSUE_TYPES));
    console.log(`\n=== ${squad.name}`);
    for (const s of h?.sprints ?? []) console.log(`  ${s.name.padEnd(16)}${s.current ? " (vigente)" : "          "} P ${s.counts.P} M ${s.counts.M} G ${s.counts.G} GG ${s.counts.GG}`);
    console.log(`  mediana P ${h?.median.P} M ${h?.median.M} G ${h?.median.G} GG ${h?.median.GG} | P85 P ${h?.p85.P} M ${h?.p85.M} G ${h?.p85.G} GG ${h?.p85.GG}`);
    console.log(`  vigente: ${JSON.stringify(h?.current ?? null)}`);
  }
  process.exit(0);
})();
