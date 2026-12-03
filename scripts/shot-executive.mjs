// Print da tabela de Features do Resumo executivo (Computador de Bordo), em localhost.
//   node --env-file=.env scripts/shot-executive.mjs <slug> <saida-sem-extensao> [dark|light]
import crypto from "node:crypto";
import puppeteer from "puppeteer";

const [slug = "renda-fixa", out = "executive", theme = "dark"] = process.argv.slice(2);
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const now = Math.floor(Date.now() / 1000);
const head = b64({ alg: "HS256", typ: "JWT" });
const body = b64({ accountId: "local-check", email: "emanuel.gomes@montebravo.com.br", displayName: "Check", isAdmin: true, allowedSquads: ["*"], iat: now, exp: now + 3600 });
const sig = crypto.createHmac("sha256", process.env.JWT_SECRET).update(`${head}.${body}`).digest("base64url");

const browser = await puppeteer.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 1200 });
  await page.evaluateOnNewDocument((t) => localStorage.setItem("theme", t), theme);
  await page.setCookie({ name: "auth-token", value: `${head}.${body}.${sig}`, domain: "localhost", path: "/" });
  await page.goto(`http://localhost:3000/dashboard/${slug}?view=bordo`, { waitUntil: "networkidle2", timeout: 300000 });
  await page.waitForFunction(() => [...document.querySelectorAll("p")].some((p) => p.textContent.includes("Domínio de Negócio")), { timeout: 240000 });
  await new Promise((r) => setTimeout(r, 1500));
  const table = await page.evaluateHandle(() => {
    const h = [...document.querySelectorAll("p")].find((p) => p.textContent.includes("Features priorizadas"));
    return h?.parentElement ?? null;
  });
  await table.asElement().screenshot({ path: `${out}-${theme}.png` });
  console.log("ok");
} finally {
  await browser.close();
}
