/**
 * Confere o filtro por colaborador do Burndown pelas APIs (nada fixo no código), no localhost:
 * - administrador vê o filtro e a lista de pessoas;
 * - no modo horas, a soma das pessoas = total do time (Comprometido, Adicionados, Concluídos);
 * - quem tem a role "Tech Leadership" no projeto vê o filtro só nas squads desse projeto;
 * - quem não é admin nem Tech Leadership não vê o filtro e recebe 403 ao tentar filtrar.
 *
 *   node --env-file=.env scripts/check-burndown-person.mjs [--squad=custodia] [--base=http://localhost:3000]
 */
import { createHmac } from "node:crypto";
import fs from "node:fs";

const arg = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split("=").slice(1).join("=");
const BASE = arg("base") ?? "http://localhost:3000";
const SLUG = arg("squad") ?? "custodia";

// Projeto da squad e as demais squads a partir da semente (src/config/squads.ts)
const src = fs.readFileSync("src/config/squads.ts", "utf8");
const squads = [...src.matchAll(/project:\s*"([^"]+)"[\s\S]*?slug:\s*"([^"]+)"/g)].map((m) => ({ project: m[1], slug: m[2] }));
const squad = squads.find((s) => s.slug === SLUG);
if (!squad) throw new Error(`Squad ${SLUG} não encontrada`);
const other = squads.find((s) => s.project !== squad.project);

const jiraAuth = "Basic " + Buffer.from(`${process.env.JIRA_EMAIL}:${process.env.JIRA_API_TOKEN}`).toString("base64");
const jira = async (p) => (await fetch(process.env.JIRA_BASE_URL + p, { headers: { Authorization: jiraAuth, Accept: "application/json" } })).json();
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const cookieFor = (p) => {
  const head = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ ...p, exp: Math.floor(Date.now() / 1000) + 900 })}`;
  return `auth-token=${head}.${createHmac("sha256", process.env.JWT_SECRET).update(head).digest("base64url")}`;
};
const call = async (path, cookie) => {
  const r = await fetch(BASE + path, { headers: { cookie } });
  return { s: r.status, j: await r.json().catch(() => null) };
};

let fail = 0;
const check = (ok, msg) => { if (!ok) fail++; console.log(`${ok ? "OK  " : "ERRO"} ${msg}`); };
const close = (a, b) => Math.abs(a - b) <= 0.15 + 0.05 * Math.max(1, b / 10);

// Administrador
const admin = cookieFor({ accountId: "check-admin", email: "admin@local", displayName: "admin", isAdmin: true, allowedProjects: [], allowedSquads: [] });
for (const mode of ["hours", "cards"]) {
  const team = await call(`/api/burndown/${SLUG}?mode=${mode}`, admin);
  const b = team.j?.burndown;
  check(team.s === 200 && team.j.canFilterPeople === true && Array.isArray(b?.people), `[${mode}] admin vê o filtro: ${b?.people?.length ?? 0} pessoa(s) | time: comprometido ${b?.committed}, adicionados ${b?.added}, concluídos ${b?.completed}, restam ${b?.remaining}`);
  if (!b?.people) continue;
  const sum = { committed: 0, added: 0, completed: 0 };
  for (const p of b.people) {
    const r = await call(`/api/burndown/${SLUG}?mode=${mode}&person=${p.accountId || "none"}`, admin);
    const pb = r.j?.burndown;
    if (r.s !== 200 || !pb) { check(false, `[${mode}] ${p.name}: ${r.s}`); continue; }
    sum.committed += pb.committed; sum.added += pb.added; sum.completed += pb.completed;
    console.log(`      ${p.name.padEnd(30)} comprometido ${pb.committed}  adicionados ${pb.added}  concluídos ${pb.completed}  restam ${pb.remaining}`);
  }
  if (mode === "hours") {
    check(close(sum.committed, b.committed) && close(sum.added, b.added) && close(sum.completed, b.completed),
      `[hours] soma das pessoas = time: ${sum.committed.toFixed(1)}/${sum.added.toFixed(1)}/${sum.completed.toFixed(1)} vs ${b.committed}/${b.added}/${b.completed}`);
  } else {
    console.log(`      (cards: itens = cards + subtasks de cada pessoa; a soma (${sum.committed + sum.added}) não precisa bater com os ${b.committed + b.added} cards do time)`);
  }
}

// Tech Leadership do projeto da squad (role achada pelo nome)
const roles = await jira(`/rest/api/3/project/${squad.project}/role`);
const roleName = Object.keys(roles).find((n) => n.toLowerCase() === "tech leadership");
const tlActors = roleName ? (await jira(`/rest/api/3/project/${squad.project}/role/${roles[roleName].split("/").pop()}`)).actors ?? [] : [];
const tl = tlActors.map((a) => a.actorUser?.accountId).find(Boolean);
if (tl) {
  const c = cookieFor({ accountId: tl, email: "tl@local", displayName: "tl", isAdmin: false, allowedProjects: [squad.project, other.project], allowedSquads: [SLUG, other.slug] });
  const own = await call(`/api/burndown/${SLUG}`, c);
  check(own.s === 200 && own.j.canFilterPeople === true, `Tech Leadership de ${squad.project} vê o filtro em ${SLUG}`);
  // Na outra squad, só se também tiver a role lá
  const oRoles = await jira(`/rest/api/3/project/${other.project}/role`);
  const oName = Object.keys(oRoles).find((n) => n.toLowerCase() === "tech leadership");
  const oActors = oName ? (await jira(`/rest/api/3/project/${other.project}/role/${oRoles[oName].split("/").pop()}`)).actors ?? [] : [];
  const tlThere = oActors.some((a) => a.actorUser?.accountId === tl);
  const o = await call(`/api/burndown/${other.slug}`, c);
  check(o.s === 200 && o.j.canFilterPeople === tlThere, `em ${other.slug} (${other.project}): filtro ${o.j?.canFilterPeople ? "visível" : "oculto"} (role lá: ${tlThere ? "sim" : "não"})`);
} else console.log(`(projeto ${squad.project} sem pessoa direta na role Tech Leadership: passo pulado)`);

// Quem não é admin nem Tech Leadership
const plain = cookieFor({ accountId: "sem-role-e2e", email: "dev@local", displayName: "dev", isAdmin: false, allowedProjects: [squad.project], allowedSquads: [SLUG] });
const p1 = await call(`/api/burndown/${SLUG}`, plain);
check(p1.s === 200 && p1.j.canFilterPeople === false && !p1.j.burndown?.people, "sem permissão: Burndown normal, sem filtro e sem lista de pessoas");
const p2 = await call(`/api/burndown/${SLUG}?person=none`, plain);
check(p2.s === 403, `sem permissão tentando filtrar: ${p2.s} ${p2.j?.message ?? ""}`);

console.log(fail ? `FALHOU: ${fail}` : "TUDO OK");
process.exit(fail ? 1 : 0);
