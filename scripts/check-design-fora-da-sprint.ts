/**
 * Design concluído fora de sprint na sprint VIGENTE de cada squad (o que a regra nova passa a contar). Só leitura.
 *   npx tsx --env-file=.env scripts/check-design-fora-da-sprint.ts
 */
import { listSquads } from "../src/services/squad-registry";
import { fetchActiveSprint } from "../src/services/jira-sprints";
import { resolveWindowStartMs } from "../src/services/live-sprint-metrics";
import { fetchExemptOutsideSprint, fetchSprintScopedCompleted } from "../src/services/jira-search";
import { calculateCycleTimeP85 } from "../src/metrics/cycle-time";

const br = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }).slice(0, 17);

(async () => {
  let total = 0;
  for (const squad of await listSquads()) {
    const active = await fetchActiveSprint(squad.boardId);
    if (!active) { console.log(`${squad.name}: sem sprint vigente`); continue; }
    const win = await resolveWindowStartMs(squad.boardId, active);
    const now = Date.now() + 60_000;
    const inSprint = await fetchSprintScopedCompleted(squad.project, active.id, win, now, false);
    const design = await fetchExemptOutsideSprint(squad.project, win, now, new Set(inSprint.map((i) => i.key)), false);
    total += design.length;
    const ct = calculateCycleTimeP85(design);
    console.log(`${squad.name.padEnd(30)} ${active.name.padEnd(20)} Design fora da sprint: ${design.length}${design.length ? ` | CT P85 do grupo ${ct.p85 ?? "—"}d | ${design.map((d) => `${d.key} (${br(d.transitions.at(-1)?.timestamp ?? "")})`).join(", ")}` : ""}`);
  }
  console.log(`TOTAL: ${total}`);
  process.exit(0);
})();
