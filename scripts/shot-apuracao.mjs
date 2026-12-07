// Print da aba Apuração em localhost.
//   node --env-file=.env scripts/shot-apuracao.mjs <slug> <saida-sem-extensao> [dark|light]
import crypto from "node:crypto";
import puppeteer from "puppeteer";

const [slug = "renda-fixa", out = "apuracao", theme = "dark"] = process.argv.slice(2);
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const now = Math.floor(Date.now() / 1000);
const head = b64({ alg: "HS256", typ: "JWT" });
const body = b64({ accountId: "local-check", email: "emanuel.gomes@montebravo.com.br", displayName: "Check", isAdmin: true, allowedSquads: ["*"], iat: now, exp: now + 3600 });
const sig = crypto.createHmac("sha256", process.env.JWT_SECRET).update(`${head}.${body}`).digest("base64url");

const browser = await puppeteer.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 1000 });
  await page.evaluateOnNewDocument((t) => localStorage.setItem("theme", t), theme);
  await page.setCookie({ name: "auth-token", value: `${head}.${body}.${sig}`, domain: "localhost", path: "/" });
  await page.goto(`http://localhost:3000/dashboard/${slug}?view=apuracao`, { waitUntil: "networkidle2", timeout: 300000 });
  await page.waitForFunction(() => [...document.querySelectorAll("h3")].some((h) => h.textContent.includes("Por sprint")) || document.body.textContent.includes("não teve sprints"), { timeout: 240000 });
  await new Promise((r) => setTimeout(r, 1500));
  console.log("tabs:", await page.evaluate(() => [...document.querySelectorAll("nav[aria-label='Visão da squad'] > *")].map((t) => t.textContent.trim()).join(" | ")));
  await page.screenshot({ path: `${out}-${theme}.png`, fullPage: true });
  console.log("ok");
} finally {
  await browser.close();
}
