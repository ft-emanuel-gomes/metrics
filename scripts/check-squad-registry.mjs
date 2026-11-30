/**
 * Teste ponta a ponta do cadastro de squads (Entrega 2) no localhost, pelas APIs (nada fixo no código):
 * cadastra uma squad de teste com um projeto real, confere que aparece na hora na home e no menu, que um usuário
 * NÃO admin com role no projeto a vê sem novo login, que desativar a esconde, e o bloqueio de value stream.
 * Só roda com S3 local (MinIO). No fim, apaga config/squads.json do MinIO (a próxima leitura recria a semente).
 *
 *   node --env-file=.env scripts/check-squad-registry.mjs [--project=RV] [--base=http://localhost:3000]
 */
import { createHmac } from "node:crypto";
import { DeleteObjectCommand, S3Client } from "@aws-sdk/client-s3";

const arg = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split("=").slice(1).join("=");
const BASE = arg("base") ?? "http://localhost:3000";
const PROJECT = (arg("project") ?? "RV").toUpperCase();
if (!/localhost|127\.0\.0\.1/.test(process.env.S3_ENDPOINT ?? "")) throw new Error("Só roda com S3_ENDPOINT local (MinIO).");

const jiraAuth = "Basic " + Buffer.from(`${process.env.JIRA_EMAIL}:${process.env.JIRA_API_TOKEN}`).toString("base64");
const jira = async (p) => (await fetch(process.env.JIRA_BASE_URL + p, { headers: { Authorization: jiraAuth, Accept: "application/json" } })).json();

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const cookieFor = (payload) => {
  const head = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ ...payload, exp: Math.floor(Date.now() / 1000) + 900 })}`;
  return `auth-token=${head}.${createHmac("sha256", process.env.JWT_SECRET).update(head).digest("base64url")}`;
};

// Admin real (as permissões são recalculadas pelo Jira a cada acesso): a conta do .env, se estiver no grupo
const me = await jira("/rest/api/3/myself");
const admins = (await jira("/rest/api/3/group/member?groupname=jira-admins-montebravo&maxResults=50")).values.map((m) => m.accountId);
if (!admins.includes(me.accountId)) throw new Error("A conta do .env não está no grupo jira-admins-montebravo.");
const adminCookie = cookieFor({ accountId: me.accountId, email: "admin-e2e@local", displayName: "admin e2e", isAdmin: true, allowedProjects: [], allowedSquads: [] });

// Acesso no Jira com a mesma regra do app (role 10002/10113, direta ou por grupo), para escolher os usuários do teste
const roleCache = new Map();
const groupCache = new Map();
async function hasAccess(accountId, project) {
  for (const role of [10002, 10113]) {
    const key = `${project}/${role}`;
    if (!roleCache.has(key)) roleCache.set(key, await jira(`/rest/api/3/project/${project}/role/${role}`));
    for (const a of roleCache.get(key).actors ?? []) {
      if (a.actorUser?.accountId === accountId) return true;
      if (a.type === "atlassian-group-role-actor" && a.actorGroup?.name) {
        const g = a.actorGroup.name;
        if (!groupCache.has(g)) groupCache.set(g, (await jira(`/rest/api/3/group/member?groupname=${encodeURIComponent(g)}&maxResults=50`)).values ?? []);
        if (groupCache.get(g).some((m) => m.accountId === accountId)) return true;
      }
    }
  }
  return false;
}

// Não admin com role direta no projeto; de preferência um que NÃO tenha acesso a algum outro projeto (checagem negativa)
const otherProjects = [...new Set((await (await fetch(`${BASE}/api/admin/squads`, { headers: { cookie: adminCookie } })).json()).squads.filter((s) => s.active).map((s) => s.project))].filter((p) => p !== PROJECT);
const candidates = [];
for (const role of [10113, 10002]) {
  const r = await jira(`/rest/api/3/project/${PROJECT}/role/${role}`);
  for (const id of (r.actors ?? []).map((a) => a.actorUser?.accountId)) if (id && !admins.includes(id) && !candidates.includes(id)) candidates.push(id);
}
let member = candidates[0] ?? null;
let forbiddenProject = null;
for (const id of candidates.slice(0, 15)) {
  for (const p of otherProjects) {
    if (!(await hasAccess(id, p))) { member = id; forbiddenProject = p; break; }
  }
  if (forbiddenProject) break;
}
// Token "velho": do login, sem nenhuma squad liberada (a squad de teste ainda nem existia)
const memberCookie = member && cookieFor({ accountId: member, email: "dev-e2e@local", displayName: "dev e2e", isAdmin: false, allowedProjects: [], allowedSquads: [] });

const call = async (path, init = {}, cookie = adminCookie) => {
  const r = await fetch(BASE + path, { ...init, headers: { cookie, "content-type": "application/json" }, redirect: "manual" });
  const ct = r.headers.get("content-type") ?? "";
  return { s: r.status, j: ct.includes("json") ? await r.json() : null, html: ct.includes("html") ? await r.text() : "" };
};

let fail = 0;
const check = (ok, msg) => { if (!ok) fail++; console.log(`${ok ? "OK  " : "ERRO"} ${msg}`); };
const stamp = Date.now().toString().slice(-5);
const NAME = `Squad Teste E2E ${stamp}`;

try {
  const reg = await call("/api/admin/squads");
  check(reg.s === 200 && reg.j.squads.length >= 9 && reg.j.valueStreams.length >= 4, `cadastro: ${reg.j?.squads.length} squads, ${reg.j?.valueStreams.length} value streams`);
  const usedCodes = new Set(reg.j.squads.map((s) => s.code));
  const code = ["99", "98", "97", "96"].find((c) => !usedCodes.has(c));

  const lk = await call(`/api/admin/jira-lookup?project=${PROJECT}&methodology=sprint&teamField=${encodeURIComponent(NAME)}`);
  check(lk.s === 200 && lk.j.project && lk.j.boards.length > 0, `Jira: projeto ${lk.j?.project?.name}, ${lk.j?.boards.length} board(s), sugerido ${lk.j?.suggestedBoardId}, Teams com itens=${lk.j?.teamFieldHasItems}`);

  const bad = await call("/api/admin/squads", { method: "POST", body: JSON.stringify({ name: NAME, code, project: "ZZZNAOEXISTE", methodology: "sprint", boardId: 1, teamFieldValue: NAME, valueStreamId: "oferta", teamSize: 4 }) });
  check(bad.s === 400, `projeto inexistente recusado: ${bad.j?.message}`);

  const created = await call("/api/admin/squads", { method: "POST", body: JSON.stringify({ name: NAME, code, project: PROJECT, methodology: "sprint", boardId: lk.j.suggestedBoardId, teamFieldValue: NAME, valueStreamId: "oferta", teamSize: 4 }) });
  const slug = created.j?.squad?.slug;
  check(created.s === 201 && !!slug, `cadastrada: /dashboard/${slug} | avisos: ${(created.j?.warnings ?? []).join(" / ") || "nenhum"}`);

  const home = await call("/");
  check(home.html.includes(`Teste E2E ${stamp}`), "aparece na hora na home (admin)");
  const dash = await call(`/dashboard/${slug}`);
  check(dash.s === 200 && dash.html.includes(`/dashboard/${slug}`), `dashboard abre (${dash.s}) e o menu tem a squad`);

  if (memberCookie) {
    const mh = await call("/", {}, memberCookie);
    check(mh.html.includes(`Teste E2E ${stamp}`), `não admin com role em ${PROJECT} vê a squad nova sem novo login`);
    if (forbiddenProject) {
      const other = reg.j.squads.find((s) => s.active && s.project === forbiddenProject);
      const md = await call(`/api/sprint-capacity/${other.slug}`, {}, memberCookie);
      check(md.s === 404 || md.s === 401, `o mesmo usuário, sem role em ${other.project}, continua sem acesso a ${other.slug} (${md.s})`);
    } else console.log(`(os usuários com role em ${PROJECT} têm acesso a todos os projetos: checagem negativa pulada)`);
  } else console.log(`(sem usuário não admin com role direta em ${PROJECT}: passo pulado)`);

  const vs = await call("/api/admin/value-streams", { method: "POST", body: JSON.stringify({ name: `VS Teste ${stamp}` }) });
  check(vs.s === 201, `value stream criado: ${vs.j?.valueStream?.id}`);
  const blocked = await call("/api/admin/value-streams/oferta", { method: "DELETE" });
  check(blocked.s === 400, `apagar value stream com squads ativas recusado: ${blocked.j?.message}`);
  const del = await call(`/api/admin/value-streams/${vs.j.valueStream.id}`, { method: "DELETE" });
  check(del.s === 200, "value stream sem squads apagado");

  const off = await call(`/api/admin/squads/${slug}`, { method: "PUT", body: JSON.stringify({ active: false }) });
  check(off.s === 200 && off.j.squad.active === false, "desativada");
  const home2 = await call("/");
  check(!home2.html.includes(`Teste E2E ${stamp}`), "sumiu da home");
  const dash2 = await call(`/api/sprint-capacity/${slug}`);
  check(dash2.s === 404, `rotas do dashboard da squad desativada: ${dash2.s}`);
  const still = (await call("/api/admin/squads")).j.squads.find((s) => s.slug === slug);
  check(still && still.active === false, "continua no cadastro (dados mantidos)");
} finally {
  // Limpa o cadastro local: a próxima leitura recria a semente das 9 squads
  const s3 = new S3Client({
    region: process.env.S3_REGION || "us-east-1",
    endpoint: process.env.S3_ENDPOINT,
    forcePathStyle: true,
    credentials: { accessKeyId: process.env.S3_ACCESS_KEY || "minioadmin", secretAccessKey: process.env.S3_SECRET_KEY || "minioadmin" },
  });
  await s3.send(new DeleteObjectCommand({ Bucket: process.env.S3_BUCKET || "metrics-data", Key: "config/squads.json" }));
  console.log("cadastro local limpo (config/squads.json apagado do MinIO; o cache do servidor expira em 60s)");
}
console.log(fail ? `FALHOU: ${fail} verificação(ões)` : "TUDO OK");
process.exit(fail ? 1 : 0);
