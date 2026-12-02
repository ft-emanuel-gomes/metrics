/**
 * Lista do filtro "Colaborador" do Burndown × integrantes da capacidade da sprint (só leitura).
 *
 *   npx tsx --env-file=.env scripts/check-burndown-people.ts
 */
import { listSquads } from "../src/services/squad-registry";
import { fetchSprintBurndown } from "../src/services/jira-burndown";

(async () => {
  for (const squad of await listSquads()) {
    try {
      const res = await fetchSprintBurndown(squad, undefined, "cards", { includePeople: true });
      if (!res) { console.log(`\n=== ${squad.name}: sem sprint`); continue; }
      const people = res.people ?? [];
      console.log(`\n=== ${squad.name} — ${res.sprint.name}: ${people.length} na lista`);
      console.log("  " + people.map((p) => p.name).join(" | "));
    } catch (e) {
      console.log(`\n=== ${squad.name}: ERRO ${(e as Error).message}`);
    }
  }
  process.exit(0);
})();
