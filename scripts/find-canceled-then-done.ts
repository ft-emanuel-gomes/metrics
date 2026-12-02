/**
 * Cards cancelados por engano e depois concluídos (Cancelado → Concluído), em todas as squads (só leitura do Jira).
 * Mostra quando foi para Cancelado, quando foi para Concluído e a última sprint do campo Sprint (onde passa a contar).
 *
 *   npx tsx --env-file=.env scripts/find-canceled-then-done.ts
 */
import fs from "node:fs";
import { getJiraClient } from "../src/services/jira-client";
import { latestSprintIdOf, normalizeCanceledThenDone } from "../src/metrics/sprint-scope";

const SPRINT_FIELD = process.env.JIRA_SPRINT_FIELD || "customfield_10020";
const src = fs.readFileSync("src/config/squads.ts", "utf8");
const projects = [...src.matchAll(/project:\s*"([^"]+)"[\s\S]*?name:\s*"([^"]+)"/g)].map((m) => ({ project: m[1], name: m[2] }));
const br = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }).slice(0, 17);

type Raw = { key: string; fields: Record<string, any>; changelog?: { histories: { created: string; items: { field: string; fromString?: string; toString?: string }[] }[] } };

(async () => {
  const client = getJiraClient();
  let total = 0;
  for (const { project, name } of projects) {
    const jql = `project = "${project}" AND status in (Concluído, Done) AND status CHANGED FROM (Cancelado, CANCELADO, Rejeitado) AND issuetype in (História, Story, Bug, Design, "Technical Debt", Kaizen, Task, Spike, Sub-task, Subtarefa, Sub-bug) AND created >= "2025-01-01"`;
    let token: string | undefined;
    const rows: string[] = [];
    do {
      const body: Record<string, unknown> = { jql, fields: ["summary", "status", "issuetype", SPRINT_FIELD], expand: "changelog", maxResults: 50 };
      if (token) body.nextPageToken = token;
      const res = await client.post<{ issues: Raw[]; nextPageToken?: string; isLast?: boolean }>("/rest/api/3/search/jql", body);
      for (const raw of res.issues) {
        const tr: { timestamp: string; fromStatus: string; toStatus: string }[] = [];
        for (const h of raw.changelog?.histories ?? []) for (const it of h.items) if (it.field === "status" && it.fromString && it.toString) tr.push({ timestamp: h.created, fromStatus: it.fromString, toStatus: it.toString });
        tr.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
        const fixed = normalizeCanceledThenDone(tr);
        if (!fixed.reopenedFromCanceled) continue;
        const lastDone = [...tr].reverse().find((t) => t.fromStatus.match(/cancel|rejeit/i));
        const cancel = [...fixed.transitions].reverse().find((t) => t.toStatus === "Concluído" || t.toStatus === "Done");
        const sprints = (raw.fields[SPRINT_FIELD] ?? []) as { id: number; name: string; startDate?: string }[];
        const latest = sprints.find((s) => s.id === latestSprintIdOf(sprints));
        rows.push(`  ${raw.key.padEnd(9)} ${String(raw.fields.issuetype?.name).padEnd(10)} cancelado ${cancel ? br(cancel.timestamp) : "?"} → concluído ${lastDone ? br(lastDone.timestamp) : "?"} | sprints: ${sprints.map((s) => s.name).join(", ") || "(nenhuma)"} | conta em: ${latest?.name ?? "(nenhuma)"} | ${String(raw.fields.summary).slice(0, 50)}`);
      }
      token = res.nextPageToken;
      if (res.isLast || !token) break;
    } while (true);
    total += rows.length;
    console.log(`\n=== ${name} (${project}): ${rows.length}`);
    rows.forEach((r) => console.log(r));
  }
  console.log(`\nTOTAL: ${total}`);
  process.exit(0);
})();
