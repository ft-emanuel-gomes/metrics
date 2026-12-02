/**
 * Levanta cards contados na Vazão de MAIS DE UMA sprint (regra da época, sprints encerradas), por squad.
 * Para cada caso: sprints em que aparece, hora exata da conclusão e a sprint em que ela cai pelo período exato
 * (início da sprint até o encerramento, sem truncar no dia). Só leitura do Jira; nada é gravado.
 *
 *   npx tsx --env-file=.env scripts/find-duplicate-throughput.ts > duplicados.txt
 */
import fs from "node:fs";
import { fetchClosedSprints } from "../src/services/jira-sprints";
import { fetchSprintCompletedIssues } from "../src/services/s3-sync-on-demand";
import { lastDoneAtMs } from "../src/metrics/sprint-scope";
import { matchesFilter } from "../src/services/metrics-from-raw";
import type { SquadConfig } from "../src/config/squads";

const TYPES = ["História", "Bug", "Task", "Tech Debt", "Kaizen", "Spike"];
const src = fs.readFileSync("src/config/squads.ts", "utf8");
const squads = [...src.matchAll(/code:\s*"([^"]+)"[\s\S]*?project:\s*"([^"]+)"[\s\S]*?name:\s*"([^"]+)"[\s\S]*?slug:\s*"([^"]+)"[\s\S]*?boardId:\s*(\d+)/g)].map(
  (m) => ({ code: m[1], project: m[2], name: m[3], slug: m[4], methodology: "sprint", boardId: Number(m[5]), teamSize: 6, r2FixVersion: "", teamFieldValue: "" }) as SquadConfig
);
const brt = (ms: number) => new Date(ms - 3 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
const releaseNum = (name: string) => Number(name.match(/R(\d+)/i)?.[1] ?? 0);

(async () => {
  let total = 0;
  const summary: string[] = [];
  for (const squad of squads) {
    const closed = (await fetchClosedSprints(squad.boardId, 999)).filter((s) => releaseNum(s.name) >= 2);
    const bySprint = new Map<number, Set<string>>();
    const doneAt = new Map<string, number>();
    for (const s of closed) {
      // Rede instável: até 4 tentativas por sprint
      let raw: Awaited<ReturnType<typeof fetchSprintCompletedIssues>> | null = null;
      for (let attempt = 1; !raw; attempt++) {
        try {
          raw = await fetchSprintCompletedIssues(squad, s);
        } catch (e) {
          if (attempt >= 4) throw e;
          await new Promise((r) => setTimeout(r, 5000 * attempt));
        }
      }
      const issues = raw.filter((i) => matchesFilter(i.issueType, TYPES));
      bySprint.set(s.id, new Set(issues.map((i) => i.key)));
      for (const i of issues) {
        const d = lastDoneAtMs(i.transitions);
        if (d !== null) doneAt.set(i.key, d);
      }
    }
    const where = new Map<string, number[]>();
    for (const [id, keys] of bySprint) for (const k of keys) where.set(k, [...(where.get(k) ?? []), id]);
    const dups = [...where.entries()].filter(([, ids]) => ids.length > 1);
    total += dups.length;
    const name = (id: number) => closed.find((s) => s.id === id)?.name ?? String(id);
    console.log(`\n=== ${squad.name} (${squad.slug}): ${closed.length} sprints encerradas da R2 em diante, ${dups.length} card(s) em mais de uma sprint`);
    for (const [key, ids] of dups.sort((a, b) => a[0].localeCompare(b[0], "en", { numeric: true }))) {
      const d = doneAt.get(key);
      const owner = d === undefined ? undefined : closed.find((s) => d >= new Date(s.startDate).getTime() && d <= new Date(s.completeDate || s.endDate).getTime());
      const fmt = ids.map((id) => {
        const s = closed.find((x) => x.id === id)!;
        return `${s.name} [${brt(new Date(s.startDate).getTime())} → ${brt(new Date(s.completeDate || s.endDate).getTime())}]`;
      });
      console.log(`  ${key}: ${fmt.join("  e  ")}\n     concluído em ${d ? brt(d) : "?"} → pertence a: ${owner ? owner.name : "nenhuma (entre sprints)"}`);
    }
    summary.push(`${squad.name.padEnd(28)} ${String(dups.length).padStart(3)} card(s)${dups.length ? " | sprints afetadas: " + [...new Set(dups.flatMap(([, ids]) => ids))].map(name).join(", ") : ""}`);
  }
  console.log(`\n=== RESUMO: ${total} card(s) contados em mais de uma sprint\n${summary.join("\n")}`);
  process.exit(0);
})();
