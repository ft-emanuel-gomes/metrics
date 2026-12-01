/**
 * Confere o seletor de sprints do Burndown pelas APIs (nada fixo no código), no localhost:
 * - opções = vigente + 2 últimas encerradas (sem vigente: só as 2 encerradas, abrindo na mais recente);
 * - sprint encerrada: curva completa até o encerramento e Concluídos = o que terminou até lá;
 * - Concluídos (cards) da encerrada × Vazão da mesma sprint na Visão Geral (mesmo filtro de tipos);
 * - modo horas: soma das pessoas = time também na encerrada;
 * - sprint fora das 3 permitidas: 400; segunda leitura da encerrada vem do cache.
 *
 *   node --env-file=.env scripts/check-burndown-sprints.mjs [--squads=consolidacao,custodia]
 */
import { createHmac } from "node:crypto";

const arg = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split("=").slice(1).join("=");
const BASE = arg("base") ?? "http://localhost:3000";
const SLUGS = (arg("squads") ?? "consolidacao,custodia").split(",");
const TYPES = "História,Bug,Task,Tech Debt,Kaizen,Spike";

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const head = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ accountId: "check-admin", email: "a@local", displayName: "a", isAdmin: true, allowedProjects: [], allowedSquads: [], exp: Math.floor(Date.now() / 1000) + 1800 })}`;
const cookie = `auth-token=${head}.${createHmac("sha256", process.env.JWT_SECRET).update(head).digest("base64url")}`;
const call = async (path) => {
  const t0 = Date.now();
  const r = await fetch(BASE + path, { headers: { cookie } });
  return { s: r.status, j: await r.json().catch(() => null), ms: Date.now() - t0 };
};
const q = (o) => new URLSearchParams(o).toString();

let fail = 0;
const check = (ok, msg) => { if (!ok) fail++; console.log(`${ok ? "OK  " : "ERRO"} ${msg}`); };

for (const slug of SLUGS) {
  console.log(`\n=== ${slug}`);
  const def = await call(`/api/burndown/${slug}?${q({ issueType: TYPES })}`);
  const b = def.j?.burndown;
  if (!b) { check(false, `sem Burndown (${def.s})`); continue; }
  const opts = b.availableSprints;
  const hasActive = opts.some((o) => o.state === "active");
  check(opts.length === (hasActive ? 3 : 2) && opts.filter((o) => o.state === "closed").length === 2,
    `opções: ${opts.map((o) => `${o.name} (${o.state === "active" ? "vigente" : "encerrada " + o.endDate.slice(0, 10)})`).join(" | ")}`);
  check(b.sprint.id === opts[0].id, `padrão abre em ${b.sprint.name} (${b.sprintState === "active" ? "vigente" : "encerrada mais recente"})`);

  const metrics = await call(`/api/metrics/${slug}?${q({ issueType: TYPES, sprints: opts.filter((o) => o.state === "closed").map((o) => o.id).join(",") })}`);
  for (const o of opts.filter((x) => x.state === "closed")) {
    const r = await call(`/api/burndown/${slug}?${q({ issueType: TYPES, sprint: String(o.id) })}`);
    const c = r.j?.burndown;
    if (!c) { check(false, `${o.name}: ${r.s} ${r.j?.message ?? ""}`); continue; }
    const last = c.rows.filter((x) => x.remaining !== null).at(-1);
    check(c.sprintState === "closed" && Math.abs(last.x - c.totalDays) < 0.01 && Math.abs(last.remaining - c.remaining) < 0.01,
      `${o.name}: comprometido ${c.committed} +${c.added} | concluídos ${c.completed} | sem concluir ${c.remaining} | curva até o fim (${c.rows.length} pontos)`);
    const pm = metrics.j?.periodMetrics?.find((m) => m.period.id === o.id);
    if (pm) console.log(`      Vazão da mesma sprint na Visão Geral: ${pm.throughput.total} (Burndown: ${c.completed} concluídos)`);
    const again = await call(`/api/burndown/${slug}?${q({ issueType: TYPES, sprint: String(o.id) })}`);
    check(again.s === 200 && again.ms < Math.max(800, r.ms / 3), `2ª leitura em cache: ${again.ms}ms (1ª: ${r.ms}ms)`);

    const h = (await call(`/api/burndown/${slug}?${q({ issueType: TYPES, sprint: String(o.id), mode: "hours" })}`)).j?.burndown;
    if (h?.people?.length) {
      let sc = 0, sd = 0;
      for (const p of h.people) {
        const pb = (await call(`/api/burndown/${slug}?${q({ issueType: TYPES, sprint: String(o.id), mode: "hours", person: p.accountId || "none" })}`)).j?.burndown;
        // Total no fim (concluído + sem concluir) é somável por pessoa; comprometido + adicionados não é
        // (horas que passam de uma pessoa para outra no meio da sprint não geram "adicionado" negativo)
        sc += (pb?.completed ?? 0) + (pb?.remaining ?? 0); sd += pb?.completed ?? 0;
      }
      check(Math.abs(sc - (h.completed + h.remaining)) < 0.5 && Math.abs(sd - h.completed) < 0.5,
        `[horas] ${o.name}: soma das ${h.people.length} pessoas ${sc.toFixed(1)}h total / ${sd.toFixed(1)}h concluídas = time ${h.completed + h.remaining}h / ${h.completed}h`);
    }
  }
}

// Sprint fora das permitidas (a 3ª encerrada de uma squad)
const any = (await call(`/api/burndown/${SLUGS[0]}`)).j?.burndown;
const closedIds = any.availableSprints.filter((o) => o.state === "closed").map((o) => o.id);
const allowed = new Set(any.availableSprints.map((o) => o.id));
const metricsAll = await call(`/api/metrics/${SLUGS[0]}`);
const older = (metricsAll.j?.periods ?? []).map((p) => p.id).find((id) => id && !allowed.has(id) && id < Math.min(...closedIds));
if (older) {
  const r = await call(`/api/burndown/${SLUGS[0]}?sprint=${older}`);
  check(r.s === 400, `sprint ${older} (fora das 3) recusada: ${r.s} ${r.j?.message ?? ""}`);
}

console.log(fail ? `\nFALHOU: ${fail}` : "\nTUDO OK");
process.exit(fail ? 1 : 0);
