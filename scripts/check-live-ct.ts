/**
 * Sprint vigente (Computador de Bordo): Vazão e Cycle Time por card, com o changelog completo. Só leitura.
 *   npx tsx --env-file=.env scripts/check-live-ct.ts <slug>
 */
import { getSquad } from "../src/services/squad-registry";
import { fetchActiveSprint } from "../src/services/jira-sprints";
import { resolveWindowStartMs } from "../src/services/live-sprint-metrics";
import { fetchSprintScopedCompleted } from "../src/services/jira-search";
import { calculateCycleTimeP85 } from "../src/metrics/cycle-time";
import { matchesFilter } from "../src/services/metrics-from-raw";
import { DEFAULT_ISSUE_TYPES } from "../src/services/dashboard-data";

const br = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }).slice(0, 17);

(async () => {
  const squad = (await getSquad(process.argv[2] ?? "custodia"))!;
  const active = await fetchActiveSprint(squad.boardId);
  if (!active) { console.log("sem sprint vigente"); process.exit(0); }
  const win = await resolveWindowStartMs(squad.boardId, active);
  const done = (await fetchSprintScopedCompleted(squad.project, active.id, win, Date.now() + 60_000, false)).filter((i) => matchesFilter(i.issueType, DEFAULT_ISSUE_TYPES));
  const ct = calculateCycleTimeP85(done);
  console.log(`=== ${active.name} (janela ${br(new Date(win).toISOString())}) | Vazão ${done.length} | CT P85 ${ct.p85}d`);
  for (const i of done) {
    const c = ct.issues.find((x) => x.key === i.key);
    console.log(`  ${i.key.padEnd(9)} ${i.issueType.padEnd(8)} CT ${c ? `${c.days}d (${br(c.startDate)} → ${br(c.endDate)})` : "sem To Do"}${i.reopenedFromCanceled ? " CANCELADO→CONCLUÍDO" : ""}`);
    for (const t of i.transitions) console.log(`       ${br(t.timestamp)}  ${t.fromStatus} → ${t.toStatus}`);
  }
  process.exit(0);
})();
