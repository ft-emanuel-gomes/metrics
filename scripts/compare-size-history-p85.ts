/**
 * Histórico × próxima sprint: mediana × P85 das contagens por tamanho nas 3 últimas sprints, e a leitura do backlog
 * atual com cada regra. Só leitura do Jira.
 *   npx tsx --env-file=.env scripts/compare-size-history-p85.ts
 */
import { listSquads } from "../src/services/squad-registry";
import { fetchSizeHistory } from "../src/services/tshirt-sizing";
import { fetchBacklogEstimate } from "../src/services/backlog-estimate";
import { matchesFilter } from "../src/services/metrics-from-raw";
import { DEFAULT_ISSUE_TYPES } from "../src/services/dashboard-data";
import { calculateP85 } from "../src/metrics/percentile";
import { TSHIRT_SIZES, type TShirtSize } from "../src/metrics/tshirt-size";

const filter = (t: string) => matchesFilter(t, DEFAULT_ISSUE_TYPES);
const reading = (size: TShirtSize, next: number, limit: number) => (size === "GG" ? (next > 0 ? "QUEBRAR" : "ok") : next > limit ? "ACIMA" : "ok");

(async () => {
  for (const squad of await listSquads()) {
    const h = await fetchSizeHistory(squad, filter).catch(() => null);
    if (!h || h.sprints.length === 0) { console.log(`\n=== ${squad.name}: sem histórico`); continue; }
    const bl = await fetchBacklogEstimate(squad, filter).catch(() => null);
    console.log(`\n=== ${squad.name} (${h.sprints.length} sprints: ${h.sprints.map((s) => s.name).join(", ")})`);
    for (const size of TSHIRT_SIZES) {
      const v = h.sprints.map((s) => s.counts[size]);
      const med = h.median[size];
      const p85 = calculateP85(v);
      const next = bl?.sizes.counts[size] ?? 0;
      console.log(`  ${size.padEnd(2)} sprints [${v.join(", ")}] | mediana ${med} | P85 ${p85 ?? "—"} | backlog ${next} | leitura: mediana ${reading(size, next, med)} · P85 ${reading(size, next, p85 ?? 0)}`);
    }
  }
  process.exit(0);
})();
