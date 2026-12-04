// Prints da Vazão por tamanho (Visão Geral) e do Comprometido por tamanho (Capacidade e Backlog), em localhost.
//   node --env-file=.env scripts/shot-tshirt.mjs <slug> <saida-sem-extensao> [dark|light]
import crypto from "node:crypto";
import puppeteer from "puppeteer";

const [slug = "renda-fixa", out = "tshirt", theme = "dark"] = process.argv.slice(2);
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const now = Math.floor(Date.now() / 1000);
const head = b64({ alg: "HS256", typ: "JWT" });
const body = b64({ accountId: "local-check", email: "emanuel.gomes@montebravo.com.br", displayName: "Check", isAdmin: true, allowedSquads: ["*"], iat: now, exp: now + 3600 });
const sig = crypto.createHmac("sha256", process.env.JWT_SECRET).update(`${head}.${body}`).digest("base64url");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function sectionWith(page, text) {
  return page.evaluateHandle((t) => {
    const el = [...document.querySelectorAll("h3")].find((h) => h.textContent.includes(t));
    let s = el;
    while (s && !s.className?.toString().includes("theme-section")) s = s.parentElement;
    return s ?? null;
  }, text);
}

const browser = await puppeteer.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 1000 });
  await page.evaluateOnNewDocument((t) => localStorage.setItem("theme", t), theme);
  await page.setCookie({ name: "auth-token", value: `${head}.${body}.${sig}`, domain: "localhost", path: "/" });

  await page.goto(`http://localhost:3000/dashboard/${slug}`, { waitUntil: "networkidle2", timeout: 300000 });
  const vg = await sectionWith(page, "Vazão por tamanho");
  if (vg.asElement()) {
    await vg.asElement().screenshot({ path: `${out}-visao-${theme}.png` });
    console.log("visao ok");
  } else console.log("visao: quadrante não encontrado");

  await page.goto(`http://localhost:3000/dashboard/${slug}?view=bordo`, { waitUntil: "networkidle2", timeout: 300000 });
  await page.waitForFunction(() => [...document.querySelectorAll("p")].some((p) => p.textContent.includes("por tamanho")), { timeout: 240000 });
  const cap = await sectionWith(page, "Capacidade da Sprint");
  // Abre a lista de cards
  await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => /^Ver os \d+ cards$/.test(b.textContent))?.click());
  await sleep(500);
  await cap.asElement().screenshot({ path: `${out}-capacidade-${theme}.png` });
  console.log("capacidade ok");

  await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent === "Backlog estimado")?.click());
  await page.waitForFunction(() => [...document.querySelectorAll("p")].some((p) => p.textContent.includes("Backlog da")), { timeout: 240000 }).catch(() => console.log("backlog: sem bloco de tamanho"));
  const bl = await sectionWith(page, "Backlog estimado");
  if (bl.asElement()) await bl.asElement().screenshot({ path: `${out}-backlog-${theme}.png` });
  console.log("backlog ok");
} finally {
  await browser.close();
}
