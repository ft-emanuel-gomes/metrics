/**
 * Qualidade (Bugs/Sub-bugs) e Transbordo por sprint encerrada: regra anterior (datas por dia) × nova (mesma janela
 * e hora exata da Vazão). Só leitura do Jira.
 *
 *   npx tsx --env-file=.env scripts/compare-quality-spill.ts [quantidade de sprints por squad, padrão 4]
 */
import fs from "node:fs";
import { fetchClosedSprints } from "../src/services/jira-sprints";
import { fetchCompletedBugs, fetchSpilledIssues } from "../src/services/jira-search";
import { fetchSprintPeriodData } from "../src/services/s3-sync-on-demand";
import type { SquadConfig } from "../src/config/squads";

const N = Number(process.argv[2] ?? 4);
const src = fs.readFileSync("src/config/squads.ts", "utf8");
const squads = [...src.matchAll(/project:\s*"([^"]+)"[\s\S]*?name:\s*"([^"]+)"[\s\S]*?slug:\s*"([^"]+)"[\s\S]*?boardId:\s*(\d+)/g)].map(
  (m) => ({ project: m[1], name: m[2], slug: m[3], methodology: "sprint", boardId: Number(m[4]), code: "", teamSize: 6, r2FixVersion: "", teamFieldValue: "" }) as SquadConfig
);
const diff = (a: { key: string }[], b: { key: string }[]) => {
  const ka = new Set(a.map((i) => i.key)), kb = new Set(b.map((i) => i.key));
  const out = [...ka].filter((k) => !kb.has(k)), inn = [...kb].filter((k) => !ka.has(k));
  return `${out.length ? ` sai ${out.join(",")}` : ""}${inn.length ? ` entra ${inn.join(",")}` : ""}`;
};

(async () => {
  for (const squad of squads) {
    const closed = (await fetchClosedSprints(squad.boardId, 999))
      .sort((a, b) => new Date(b.startDate).getTime() - new Date(a.startDate).getTime()).slice(0, N);
    console.log(`\n=== ${squad.name}`);
    for (const s of closed) {
      const end = s.completeDate || s.endDate;
      const [oldBugs, oldSpill, fresh] = await Promise.all([
        fetchCompletedBugs(squad.project, s.id, s.startDate, end),
        fetchSpilledIssues(squad.project, s.id, s.startDate, end),
        fetchSprintPeriodData(squad, s),
      ]);
      const b = `Bug ${oldBugs.bugs.length}→${fresh.bugs.length}${diff(oldBugs.bugs, fresh.bugs)}`;
      const sb = `Sub-bug ${oldBugs.subBugs.length}→${fresh.subBugs.length}${diff(oldBugs.subBugs, fresh.subBugs)}`;
      const sp = `Transbordo ${oldSpill.length}→${fresh.spilledIssues.length}${diff(oldSpill, fresh.spilledIssues)}`;
      console.log(`  ${s.name.padEnd(20)} ${b} | ${sb} | ${sp}`);
    }
  }
  process.exit(0);
})();
