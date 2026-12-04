/**
 * Resumo executivo: Domínio de Negócio de cada Feature e Compromisso da Release do domínio (só leitura).
 *   npx tsx --env-file=.env scripts/check-release-commitment.ts renda-fixa custodia
 */
import { getSquad } from "../src/services/squad-registry";
import { fetchSprintExecutive } from "../src/services/sprint-executive";

(async () => {
  for (const slug of process.argv.slice(2)) {
    const squad = (await getSquad(slug))!;
    const r = await fetchSprintExecutive(squad);
    if (!r) { console.log(`=== ${slug}: sem sprint vigente`); continue; }
    console.log(`\n=== ${squad.name} — ${r.sprint.name} | release: ${r.releaseCommitment?.releaseName ?? "(sem)"}`);
    const seen = new Set<string>();
    for (const f of r.features) {
      const dk = f.domain?.key ?? "-";
      if (!seen.has(dk)) {
        seen.add(dk);
        const c = f.domain ? r.releaseCommitment?.domains[f.domain.key] : undefined;
        console.log(`  [${dk}] ${f.domain?.title ?? "Sem domínio"} — release: ${c ? `${c.pct}% (${c.done}/${c.total}; IN ${c.byType.initiative.done}/${c.byType.initiative.total}, EP ${c.byType.epic.done}/${c.byType.epic.total}, FT ${c.byType.feature.done}/${c.byType.feature.total})` : "sem itens"}`);
      }
      console.log(`      ${f.key} ${f.title.slice(0, 60)} | sprint ${f.allocatedHours.pct}%`);
    }
    const shown = new Set(r.features.map((f) => f.domain?.key).filter(Boolean));
    const others = Object.values(r.releaseCommitment?.domains ?? {}).filter((d) => !shown.has(d.key));
    if (others.length) console.log(`  domínios com itens na release e sem Feature na sprint: ${others.map((d) => `${d.title} ${d.pct}%`).join(", ")}`);
  }
  process.exit(0);
})();
