/**
 * Apuração da release (aba Apuração), só leitura do Jira (os períodos que faltarem no S3 local são gravados).
 *   npx tsx --env-file=.env scripts/check-release-assessment.ts renda-fixa custodia
 */
import { getSquad } from "../src/services/squad-registry";
import { fetchReleaseAssessment } from "../src/services/release-assessment";
import { DEFAULT_ISSUE_TYPES } from "../src/services/dashboard-data";

(async () => {
  for (const slug of process.argv.slice(2)) {
    const squad = await getSquad(slug);
    if (!squad) { console.log(`${slug}: não encontrada`); continue; }
    const r = await fetchReleaseAssessment(squad, undefined, DEFAULT_ISSUE_TYPES);
    const a = r.assessment;
    console.log(`\n=== ${squad.name} — ${r.release?.name ?? "(sem release)"}`);
    if (!a) continue;
    for (const s of a.sprints) console.log(`  ${s.name.padEnd(14)} Vazão ${String(s.throughput).padStart(3)} | CT P85 ${String(s.cycleTimeP85 ?? "—").padStart(3)} | Bugs ${s.bugs} Sub-bugs ${s.subBugs} | correção P85 ${s.defectsP85 ?? "—"}`);
    console.log(`  RELEASE: ${a.sprints.length} sprints | Vazão ${a.throughput} | CT P85 ${a.cycleTimeP85} (${a.cycleTimeSample} cards) | Bugs ${a.bugs} (P85 ${a.bugP85}) | Sub-bugs ${a.subBugs} (P85 ${a.subBugP85}) | defeitos P85 ${a.defectsP85} (${a.defectsSample})`);
  }
  process.exit(0);
})();
