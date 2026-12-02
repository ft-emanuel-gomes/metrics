/**
 * Efeito da correção do histórico na Vazão (só leitura do Jira; nada é gravado):
 * por sprint encerrada da R2 em diante, Vazão de hoje (regra da época) × corrigida (cada card numa sprint só,
 * concluído entre o fechamento da anterior e o encerramento). Confere que não sobra card em duas sprints.
 *
 *   npx tsx --env-file=.env scripts/compare-history-throughput.ts
 */
import fs from "node:fs";
import { fetchClosedSprints } from "../src/services/jira-sprints";
import { fetchCompletedIssuesWithChangelogs } from "../src/services/jira-search";
import { fetchSprintCompletedIssues } from "../src/services/s3-sync-on-demand";
import { matchesFilter } from "../src/services/metrics-from-raw";
import type { SquadConfig } from "../src/config/squads";

const TYPES = ["História", "Bug", "Task", "Tech Debt", "Kaizen", "Spike"];
const src = fs.readFileSync("src/config/squads.ts", "utf8");
const squads = [...src.matchAll(/project:\s*"([^"]+)"[\s\S]*?name:\s*"([^"]+)"[\s\S]*?slug:\s*"([^"]+)"[\s\S]*?boardId:\s*(\d+)/g)].map(
  (m) => ({ project: m[1], name: m[2], slug: m[3], methodology: "sprint", boardId: Number(m[4]), code: "", teamSize: 6, r2FixVersion: "", teamFieldValue: "" }) as SquadConfig
);
const releaseNum = (name: string) => Number(name.match(/R(\d+)/i)?.[1] ?? 0);
async function retry<T>(fn: () => Promise<T>): Promise<T> {
  for (let a = 1; ; a++) {
    try { return await fn(); } catch (e) { if (a >= 4) throw e; await new Promise((r) => setTimeout(r, 5000 * a)); }
  }
}

(async () => {
  let before = 0, after = 0, changed = 0, sprintsTotal = 0, leftovers = 0;
  for (const squad of squads) {
    const closed = (await retry(() => fetchClosedSprints(squad.boardId, 999))).filter((s) => releaseNum(s.name) >= 2)
      .sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime());
    const seen = new Map<string, string>();
    const rows: string[] = [];
    let sb = 0, sa = 0;
    for (const s of closed) {
      const end = s.completeDate || s.endDate;
      const legacyMain = await retry(() => fetchCompletedIssuesWithChangelogs(squad.project, s.id, s.startDate, end));
      const legacyAll = await retry(() => fetchCompletedIssuesWithChangelogs(squad.project, null, s.startDate, end));
      const keys = new Set(legacyMain.map((i) => i.key));
      const legacy = [...legacyMain, ...legacyAll.filter((i) => i.issueType === "Design" && !keys.has(i.key))].filter((i) => matchesFilter(i.issueType, TYPES));
      const corrected = (await retry(() => fetchSprintCompletedIssues(squad, s))).filter((i) => matchesFilter(i.issueType, TYPES));
      for (const i of corrected) {
        if (seen.has(i.key)) { leftovers++; console.log(`  SOBROU DUPLICADO ${i.key}: ${seen.get(i.key)} e ${s.name}`); }
        seen.set(i.key, s.name);
      }
      const lk = new Set(legacy.map((i) => i.key)), ck = new Set(corrected.map((i) => i.key));
      const out = [...lk].filter((k) => !ck.has(k)), inn = [...ck].filter((k) => !lk.has(k));
      sb += legacy.length; sa += corrected.length; sprintsTotal++;
      if (legacy.length !== corrected.length || out.length || inn.length) {
        changed++;
        rows.push(`  ${s.name.padEnd(22)} ${String(legacy.length).padStart(3)} → ${String(corrected.length).padStart(3)}${out.length ? ` | sai: ${out.join(", ")}` : ""}${inn.length ? ` | entra: ${inn.join(", ")}` : ""}`);
      }
    }
    before += sb; after += sa;
    console.log(`\n=== ${squad.name}: ${closed.length} sprints | Vazão total ${sb} → ${sa} (${sa - sb >= 0 ? "+" : ""}${sa - sb})`);
    rows.forEach((r) => console.log(r));
  }
  console.log(`\n=== RESUMO: ${sprintsTotal} sprints, ${changed} mudam | Vazão total ${before} → ${after} (${after - before}) | duplicados que sobraram: ${leftovers}`);
  process.exit(0);
})();
