/**
 * Confere a regra full de Vazão (src/metrics/sprint-scope.ts) no localhost, pelas APIs e pela mesma busca do app:
 * 1. sprint vigente (iniciada a partir de 01/12/2026): Vazão do Computador de Bordo = Concluídos do Burndown;
 * 2. a busca da regra full aplicada às 2 últimas encerradas = Concluídos do Burndown delas (prova da mesma base);
 * 3. histórico intacto: Vazão das encerradas na Visão Geral segue a regra da época.
 *
 *   npx tsx --env-file=.env scripts/check-sprint-scope.ts
 */
import { createHmac } from "node:crypto";
import fs from "node:fs";
import { fetchSprintScopedCompleted } from "../src/services/jira-search";
import { resolveWindowStartMs } from "../src/services/live-sprint-metrics";
import { fetchClosedSprints } from "../src/services/jira-sprints";
import { matchesFilter } from "../src/services/metrics-from-raw";
import { usesSprintScopedRule } from "../src/metrics/sprint-scope";

const BASE = "http://localhost:3000";
const TYPES = "História,Bug,Task,Tech Debt,Kaizen,Spike";
const types = TYPES.split(",");
const squads = [...fs.readFileSync("src/config/squads.ts", "utf8").matchAll(/project:\s*"([^"]+)"[\s\S]*?slug:\s*"([^"]+)"[\s\S]*?boardId:\s*(\d+)/g)].map((m) => ({ project: m[1], slug: m[2], boardId: Number(m[3]) }));

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const head = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ accountId: "check", email: "c@l", displayName: "c", isAdmin: true, allowedProjects: [], allowedSquads: [], exp: Math.floor(Date.now() / 1000) + 1800 })}`;
const cookie = `auth-token=${head}.${createHmac("sha256", process.env.JWT_SECRET as string).update(head).digest("base64url")}`;
const call = async (p: string) => (await fetch(BASE + p, { headers: { cookie } })).json();
const q = (o: Record<string, string>) => new URLSearchParams(o).toString();

let fail = 0;
const check = (ok: boolean, msg: string) => { if (!ok) fail++; console.log(`${ok ? "OK  " : "ERRO"} ${msg}`); };

(async () => {
  for (const s of squads) {
    console.log(`\n=== ${s.slug}`);
    const live = (await call(`/api/live-sprint/${s.slug}?${q({ issueType: TYPES })}`))?.live;
    const bd = (await call(`/api/burndown/${s.slug}?${q({ issueType: TYPES })}`)).burndown;
    if (live?.state === "active" && bd?.sprintState === "active") {
      const scoped = usesSprintScopedRule(live.sprint.startDate);
      check(scoped && live.throughput.total === bd.completed,
        `vigente ${live.sprint.name} (regra full: ${scoped ? "sim" : "não"}): Vazão ${live.throughput.total} | Burndown concluídos ${bd.completed}`);
    } else console.log(`(sem sprint vigente iniciada: ${live?.sprint?.name ?? "-"} ${live?.state ?? ""})`);

    const closed = await fetchClosedSprints(s.boardId, 2);
    const metrics = await call(`/api/metrics/${s.slug}?${q({ issueType: TYPES, sprints: closed.map((c) => c.id).join(",") })}`);
    for (const c of closed) {
      const win = await resolveWindowStartMs(s.boardId, c);
      const full = (await fetchSprintScopedCompleted(s.project, c.id, win, new Date(c.completeDate || c.endDate).getTime(), false))
        .filter((i) => matchesFilter(i.issueType, types));
      const cb = (await call(`/api/burndown/${s.slug}?${q({ issueType: TYPES, sprint: String(c.id) })}`)).burndown;
      const hist = metrics.periodMetrics?.find((m: { period: { id: number } }) => m.period.id === c.id)?.throughput.total;
      check(cb && full.length === cb.completed && !usesSprintScopedRule(c.startDate),
        `${c.name}: regra full ${full.length} = Burndown ${cb?.completed} | histórico (regra da época corrigida, cada card numa sprint só): Vazão ${hist}`);
    }
  }
  console.log(fail ? `\nFALHOU: ${fail}` : "\nTUDO OK");
  process.exit(fail ? 1 : 0);
})();
