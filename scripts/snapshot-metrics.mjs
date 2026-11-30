/**
 * Paridade: grava os números de /api/metrics/{slug} de todas as squads num arquivo, para comparar duas versões.
 * Squads lidas de src/config/squads.ts (semente, existe em todas as versões). Nada é gravado no app.
 *
 *   node --env-file=.env scripts/snapshot-metrics.mjs --out=antes.json
 *   node --env-file=.env scripts/snapshot-metrics.mjs --out=depois.json --compare=antes.json
 */
import { createHmac } from "node:crypto";
import fs from "node:fs";

const arg = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split("=").slice(1).join("=");
const BASE = arg("base") ?? "http://localhost:3000";
const out = arg("out");
const compare = arg("compare");
if (!out) throw new Error("Informe --out=arquivo.json");

const slugs = [...fs.readFileSync("src/config/squads.ts", "utf8").matchAll(/slug:\s*"([^"]+)"/g)].map((m) => m[1]);
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const head = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ accountId: "snapshot", email: "snapshot@local", displayName: "snapshot", isAdmin: true, allowedProjects: [], allowedSquads: slugs, exp: Math.floor(Date.now() / 1000) + 1800 })}`;
const cookie = `auth-token=${head}.${createHmac("sha256", process.env.JWT_SECRET).update(head).digest("base64url")}`;

// Campos que mudam a cada chamada (horário da geração) não entram na comparação
const VOLATILE = /^(generatedAt|asOf|updatedAt|fetchedAt|timestamp|_source|lastSync.*)$/i;
const clean = (v) =>
  Array.isArray(v) ? v.map(clean) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k]) => !VOLATILE.test(k)).map(([k, x]) => [k, clean(x)])) : v;

// Objeto da squad na resposta: compara só os campos de antes do cadastro (o cadastro acrescenta value stream,
// perfil e situação, que não mudam nenhum número)
const SQUAD_FIELDS = ["code", "project", "name", "slug", "methodology", "boardId", "teamSize", "r2FixVersion", "teamFieldValue"];
const normalize = (d) =>
  d && typeof d === "object" && d.squad && typeof d.squad === "object"
    ? { ...d, squad: Object.fromEntries(SQUAD_FIELDS.filter((k) => k in d.squad).map((k) => [k, d.squad[k]])) }
    : d;

const snap = {};
for (const slug of slugs) {
  const r = await fetch(`${BASE}/api/metrics/${slug}`, { headers: { cookie } });
  const body = await r.json().catch(() => null);
  snap[slug] = { status: r.status, data: normalize(clean(body)) };
  console.log(`${slug}: ${r.status}`);
}
fs.writeFileSync(out, JSON.stringify(snap, null, 1));

if (compare) {
  const before = Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(compare, "utf8"))).map(([k, v]) => [k, { ...v, data: normalize(v.data) }]));
  let diffs = 0;
  for (const slug of slugs) {
    const a = JSON.stringify(before[slug]);
    const b = JSON.stringify(snap[slug]);
    if (a !== b) {
      diffs++;
      // Primeiro ponto em que diferem, para investigar
      let i = 0;
      while (i < a.length && a[i] === b[i]) i++;
      console.log(`DIFERENTE ${slug}: ...${a.slice(Math.max(0, i - 80), i + 80)}\n   vs ...${(b ?? "").slice(Math.max(0, i - 80), i + 80)}`);
    } else console.log(`igual ${slug}`);
  }
  console.log(diffs === 0 ? `PARIDADE OK: ${slugs.length} squads iguais` : `PARIDADE FALHOU: ${diffs} squad(s) diferentes`);
  process.exit(diffs ? 1 : 0);
}
