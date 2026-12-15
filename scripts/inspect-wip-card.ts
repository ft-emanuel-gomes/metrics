/**
 * Histórico de status de um card e o início do WIP Aging calculado pelo app (só leitura do Jira).
 *   npx tsx --env-file=.env scripts/inspect-wip-card.ts AS-1202
 */
import { searchAll } from "../src/services/jira-burndown";
import { findFlowStart } from "../src/metrics/wip-aging";
import { isCommittedStatus, isPreFlowStatus, isTodoStatus } from "../src/config/status-mapping";

(async () => {
  for (const key of process.argv.slice(2)) {
    const [r] = await searchAll(`key = ${key}`, ["summary", "status", "created", "issuetype"], true);
    if (!r) { console.log(`${key}: não encontrado`); continue; }
    const tr = (r.changelog?.histories ?? [])
      .flatMap((h) => h.items.filter((i) => i.field === "status").map((i) => ({ timestamp: h.created, fromStatus: i.fromString as string, toStatus: i.toString as string })))
      .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    console.log(`\n${key} | ${r.fields.issuetype.name} | criado ${r.fields.created} | status atual ${r.fields.status.name}`);
    for (const t of tr) {
      const tag = isPreFlowStatus(t.toStatus) || isTodoStatus(t.toStatus) ? "ZERA" : isCommittedStatus(t.toStatus) ? "fluxo" : "?";
      console.log(`  ${t.timestamp.slice(0, 16)}  ${t.fromStatus} -> ${t.toStatus}  [${tag}]`);
    }
    const start = findFlowStart(tr, r.fields.created);
    console.log(`  início do WIP Aging: ${start}  (${start ? Math.floor((Date.now() - new Date(start).getTime()) / 86_400_000) : "-"} dias)`);
  }
  process.exit(0);
})();
