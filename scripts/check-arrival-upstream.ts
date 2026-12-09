/**
 * Arrival & Throughput e WIP Upstream (Computador de Bordo), só leitura do Jira.
 *   npx tsx --env-file=.env scripts/check-arrival-upstream.ts lifecycle custodia
 */
import { getSquad } from "../src/services/squad-registry";
import { fetchArrivalThroughputInputs } from "../src/services/arrival-throughput";
import { fetchUpstreamWip } from "../src/services/upstream-wip";
import { listReleaseOptions } from "../src/services/release-progress";
import { fetchReleaseAssessment } from "../src/services/release-assessment";
import { matchesFilter } from "../src/services/metrics-from-raw";
import { DEFAULT_ISSUE_TYPES } from "../src/services/dashboard-data";

(async () => {
  const filter = (t: string) => matchesFilter(t, DEFAULT_ISSUE_TYPES);
  const progressNames = (await listReleaseOptions()).map((r) => `${r.name} [${r.state}]`);
  console.log("Releases do Progresso:", progressNames.join(" | "));
  for (const slug of process.argv.slice(2)) {
    const squad = await getSquad(slug);
    if (!squad) { console.log(`${slug}: não encontrada`); continue; }
    console.log(`\n=== ${squad.name}`);
    const t0 = Date.now();
    const inputs = await fetchArrivalThroughputInputs(squad, filter, DEFAULT_ISSUE_TYPES.join(","));
    for (const s of inputs) console.log(`  ${s.state.padEnd(6)} ${s.name.padEnd(16)} arrival=${s.arrival} throughput=${s.throughput ?? "(props)"} ${s.startDate?.slice(0, 10) ?? "?"} → ${s.endDate?.slice(0, 10) ?? "?"}`);
    console.log(`  arrival em ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    const t1 = Date.now();
    const up = await fetchUpstreamWip(squad, filter);
    const byStatus = up.columns.map((c) => `${c}=${up.wip.issues.filter((i) => i.status === c).length}`).join(", ");
    console.log(`  upstream: ${up.wip.totalWip} cards | colunas: ${byStatus} | mais antigo: ${up.wip.issues[0]?.key ?? "-"} ${up.wip.issues[0]?.agingDays ?? ""}d | espera ${up.wip.waiting?.length ?? 0} (mais antigo ${up.wip.waiting?.[0]?.key ?? "-"} ${up.wip.waiting?.[0]?.agingDays ?? ""}d) | bloqueados ${up.wip.issues.filter((i) => i.blocked).length} | ${((Date.now() - t1) / 1000).toFixed(1)}s`);
    const ra = await fetchReleaseAssessment(squad, undefined, DEFAULT_ISSUE_TYPES);
    console.log(`  releases da Apuração: ${ra.releases.map((r) => r.name).join(" | ")}`);
  }
  process.exit(0);
})();
