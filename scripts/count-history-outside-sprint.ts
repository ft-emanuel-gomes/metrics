/**
 * Quantos cards CONCLUÍDOS FORA da sprint o histórico (sprints iniciadas antes de 01/12/2026) conta hoje, por squad e
 * por tipo. Regra da época = concluídos no período, estejam ou não na sprint. Só leitura.
 *   npx tsx --env-file=.env scripts/count-history-outside-sprint.ts
 */
import { listSquads } from "../src/services/squad-registry";
import { fetchClosedSprints } from "../src/services/jira-sprints";
import { fetchSprintScopedData } from "../src/services/jira-search";
import { fetchSprintPeriodData } from "../src/services/s3-sync-on-demand";
import { resolveWindowStartMs } from "../src/services/live-sprint-metrics";
import { usesSprintScopedRule } from "../src/metrics/sprint-scope";

const releaseNum = (name: string) => Number(name.match(/R\s*(\d+)/i)?.[1] ?? 0);

(async () => {
  const grand: Record<string, number> = {};
  let grandTotal = 0, grandAll = 0;
  for (const squad of await listSquads()) {
    const closed = (await fetchClosedSprints(squad.boardId, 999)).filter((s) => releaseNum(s.name) >= 2 && !usesSprintScopedRule(s.startDate));
    const byType: Record<string, number> = {};
    let outside = 0, all = 0, sprintsWith = 0;
    for (const s of closed) {
      const end = s.completeDate || s.endDate;
      const win = await resolveWindowStartMs(squad.boardId, s);
      const inSprint = new Set((await fetchSprintScopedData(squad.project, s.id, win, new Date(end).getTime(), true)).completed.map((i) => i.key));
      const merged = (await fetchSprintPeriodData(squad, s)).completedIssues;
      const out = merged.filter((i) => !inSprint.has(i.key));
      all += merged.length;
      outside += out.length;
      if (out.length) sprintsWith++;
      for (const i of out) { byType[i.issueType] = (byType[i.issueType] ?? 0) + 1; grand[i.issueType] = (grand[i.issueType] ?? 0) + 1; }
    }
    grandTotal += outside; grandAll += all;
    console.log(`${squad.name.padEnd(30)} sprints ${String(closed.length).padStart(2)} | concluídos ${String(all).padStart(3)} | fora de sprint ${String(outside).padStart(3)} em ${sprintsWith} sprints | ${Object.entries(byType).map(([k, v]) => `${k} ${v}`).join(", ") || "-"}`);
  }
  console.log(`TOTAL: concluídos ${grandAll} | fora de sprint ${grandTotal} | ${Object.entries(grand).map(([k, v]) => `${k} ${v}`).join(", ")}`);
  process.exit(0);
})();
