// Selo de bloqueio do Resumo executivo some ao escolher uma release encerrada no filtro do Progresso da Release.
//   node --env-file=.env scripts/check-badge-past-release.mjs <slug> <saida-sem-extensao>
import crypto from "node:crypto";
import puppeteer from "puppeteer";

const [slug = "renda-fixa", out = "badge"] = process.argv.slice(2);
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const now = Math.floor(Date.now() / 1000);
const head = b64({ alg: "HS256", typ: "JWT" });
const body = b64({ accountId: "local-check", email: "emanuel.gomes@montebravo.com.br", displayName: "Check", isAdmin: true, allowedSquads: ["*"], iat: now, exp: now + 3600 });
const sig = crypto.createHmac("sha256", process.env.JWT_SECRET).update(`${head}.${body}`).digest("base64url");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const badge = () => [...document.querySelectorAll("section[aria-label='Resumo executivo da sprint'] .ds-badge")].map((b) => b.textContent.trim()).find((t) => /bloque|Sem bloqueios/.test(t)) ?? "(nenhum)";

const browser = await puppeteer.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 1000 });
  await page.setCookie({ name: "auth-token", value: `${head}.${body}.${sig}`, domain: "localhost", path: "/" });
  await page.goto(`http://localhost:3000/dashboard/${slug}?view=bordo`, { waitUntil: "networkidle2", timeout: 300000 });
  await page.waitForFunction(() => !!document.querySelector("section[aria-label='Resumo executivo da sprint'] select"), { timeout: 240000 });
  await sleep(2000);
  console.log("vigente:", await page.evaluate(badge));
  const sel = "section[aria-label='Resumo executivo da sprint'] select";
  const past = await page.$eval(sel, (s) => [...s.options].find((o) => !/vigente/.test(o.textContent))?.value);
  await page.select(sel, past);
  await sleep(6000);
  console.log(`encerrada (${past}):`, await page.evaluate(badge));
  const sec = await page.$("section[aria-label='Resumo executivo da sprint']");
  await sec.screenshot({ path: `${out}-encerrada.png`, clip: undefined });
  const cur = await page.$eval(sel, (s) => [...s.options].find((o) => /vigente/.test(o.textContent))?.value);
  await page.select(sel, cur);
  await sleep(6000);
  console.log("de volta à vigente:", await page.evaluate(badge));
} finally {
  await browser.close();
}
