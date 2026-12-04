/**
 * Vazão e Cycle Time por card das últimas sprints encerradas de uma squad, com o changelog real (só leitura).
 *   npx tsx --env-file=.env scripts/check-squad-ct.ts <slug> [sprints]
 */
import { getSquad } from "../src/services/squad-registry";
import { fetchClosedSprints } from "../src/services/jira-sprints";
import { fetchSprintPeriodData } from "../src/services/s3-sync-on-demand";
import { calculateCycleTimeP85 } from "../src/metrics/cycle-time";
import { matchesFilter } from "../src/services/metrics-from-raw";
import { DEFAULT_ISSUE_TYPES } from "../src/services/dashboard-data";

const br = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }).slice(0, 17);

(async () => {
  const squad = (await getSquad(process.argv[2] ?? "custodia"))!;
  const n = Number(process.argv[3] ?? 3);
  const closed = (await fetchClosedSprints(squad.boardId, n)).sort((a, b) => a.startDate.localeCompare(b.startDate));
  for (const s of closed) {
    const data = await fetchSprintPeriodData(squad, s);
    const done = data.completedIssues.filter((i) => matchesFilter(i.issueType, DEFAULT_ISSUE_TYPES));
    const ct = calculateCycleTimeP85(done.map((i) => ({ key: i.key, transitions: i.transitions })));
    console.log(`\n=== ${s.name} (${br(s.startDate)} → ${br(s.completeDate || s.endDate)}) | Vazão ${done.length} | CT P85 ${ct.p85}d`);
    for (const i of done) {
      const c = ct.issues.find((x) => x.key === i.key);
      const flags = [i.reopenedFromCanceled ? "CANCELADO→CONCLUÍDO" : ""].filter(Boolean).join(" ");
      console.log(`  ${i.key.padEnd(9)} ${i.issueType.padEnd(8)} CT ${c ? `${c.days}d (${br(c.startDate)} → ${br(c.endDate)})` : "sem To Do"} ${flags}`);
      for (const t of i.transitions) console.log(`       ${br(t.timestamp)}  ${t.fromStatus} → ${t.toStatus}`);
    }
  }
  process.exit(0);
})();
