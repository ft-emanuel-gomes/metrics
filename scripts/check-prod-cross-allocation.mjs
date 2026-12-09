// No servidor: quem passa de 100% de atuação somando as squads, na sprint vigente e na próxima (só leitura da API).
//   node --env-file=.env /tmp/check-prod-cross-allocation.mjs
import crypto from "node:crypto";
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const now = Math.floor(Date.now() / 1000);
const head = b64({ alg: "HS256", typ: "JWT" });
const body = b64({ accountId: "checagem-sistema", email: "sistema@checagem", displayName: "Checagem", isAdmin: true, allowedProjects: [], allowedSquads: [], iat: now, exp: now + 600 });
const sig = crypto.createHmac("sha256", process.env.JWT_SECRET).update(`${head}.${body}`).digest("base64url");
const headers = { Cookie: `auth-token=${head}.${body}.${sig}` };
const get = async (p) => (await fetch(`http://localhost:3000${p}`, { headers })).json();
const DAY = 86_400_000;
const overlap = (a, b) => {
  if (a.startDate && a.endDate && b.startDate && b.endDate) {
    return Math.min(+new Date(a.endDate), +new Date(b.endDate)) - Math.max(+new Date(a.startDate), +new Date(b.startDate)) >= DAY;
  }
  return a.state === b.state;
};

const { squads } = await get("/api/admin/squads");
const entries = []; // { squad, sprint, accountId, name, pct }
for (const s of squads.filter((x) => x.active && x.methodology === "sprint")) {
  const { sprints } = await get(`/api/admin/squads/${s.slug}/capacity`);
  for (const sp of sprints ?? []) {
    const { capacity } = await get(`/api/admin/squads/${s.slug}/capacity/${sp.id}`);
    for (const m of capacity?.members ?? []) {
      if (m.removed || m.allocationPct <= 0) continue;
      entries.push({ squad: s.name, sprint: sp, accountId: m.accountId, name: m.name, pct: m.allocationPct, source: capacity.source });
    }
  }
}

let found = 0;
for (const state of ["active", "future"]) {
  const label = state === "active" ? "VIGENTE" : "PRÓXIMA";
  const seen = new Set();
  console.log(`\n=== ${label}`);
  for (const e of entries.filter((x) => x.sprint.state === state)) {
    const group = entries.filter((x) => x.accountId === e.accountId && overlap(x.sprint, e.sprint));
    const total = group.reduce((t, x) => t + x.pct, 0);
    const key = `${e.accountId}:${group.map((g) => g.squad).sort().join(",")}`;
    if (total <= 100 || seen.has(key)) continue;
    seen.add(key);
    found++;
    console.log(`  ${e.name}: ${total}% → ${group.map((g) => `${g.squad} ${g.pct}% (${g.sprint.name}, ${g.source})`).join(" + ")}`);
  }
  if (![...seen].length) console.log("  ninguém acima de 100%");
}
console.log(`\nPessoas em mais de uma squad (qualquer %): ${new Set(entries.filter((e) => entries.some((x) => x.accountId === e.accountId && x.squad !== e.squad)).map((e) => e.name)).size}`);
console.log(`Total de casos acima de 100%: ${found}`);
