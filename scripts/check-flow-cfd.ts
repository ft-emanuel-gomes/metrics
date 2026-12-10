/**
 * CFD e Funil do Upstream (Computador de Bordo), só leitura do Jira.
 *   npx tsx --env-file=.env scripts/check-flow-cfd.ts lifecycle
 */
import { getSquad } from "../src/services/squad-registry";
import { fetchFlow } from "../src/services/flow-cfd";
import { matchesFilter } from "../src/services/metrics-from-raw";
import { DEFAULT_ISSUE_TYPES } from "../src/services/dashboard-data";
import { getSprintNamer } from "../src/services/sprint-display";

(async () => {
  const namer = await getSprintNamer();
  for (const slug of process.argv.slice(2)) {
    const squad = await getSquad(slug);
    if (!squad) continue;
    const t0 = Date.now();
    const f = await fetchFlow(squad, (t) => matchesFilter(t, DEFAULT_ISSUE_TYPES), "sprints", (n, s) => namer(n, s ?? new Date().toISOString()));
    console.log(`\n=== ${squad.name} | ${f.periodLabel} | ${((Date.now() - t0) / 1000).toFixed(1)}s | ${f.cfd.days.length} dias`);
    const last = f.cfd.days[f.cfd.days.length - 1];
    console.log("  hoje:", Object.entries(last.counts).filter(([, v]) => v > 0).map(([k, v]) => `${k}=${v}`).join(", "));
    const s = f.cfd.summary;
    console.log(`  chegada ${s.arrivals} (${s.arrivalRate}/dia) | concluídos ${s.completed} (${s.throughputRate}/dia) | WIP médio ${s.avgWip} | tempo médio ${s.avgDays}d`);
    for (const d of f.funnel.slice(0, 3)) {
      console.log(
        `  funil ${d.date}: ` +
          d.stages.map((x) => `${x.stage} ${x.previous}+${x.entered}-${x.left}=${x.count}${x.previous + x.entered - x.left === x.count ? " ok" : " ERRO"}`).join(" | ") +
          ` | Selecionado ${d.selected.count} (+${d.toSelected.total} no dia: ${JSON.stringify(d.toSelected.byOrigin)}) | do Backlog ${d.enteredFromBacklog} | ` +
          d.moves.map((m) => `${m.from}→${m.to} ↓${m.forward} ↑${m.back}`).join("; ")
      );
    }
  }
  process.exit(0);
})();
