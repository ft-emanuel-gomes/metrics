// Print do card do Burndown (Computador de Bordo) em localhost, em duas larguras.
//   node --env-file=.env scripts/shot-burndown.mjs <slug> <saida-sem-extensao>
import crypto from "node:crypto";
import puppeteer from "puppeteer";

const [slug = "assessoria", out = "burndown", mode = "cards"] = process.argv.slice(2);
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const now = Math.floor(Date.now() / 1000);
const head = b64({ alg: "HS256", typ: "JWT" });
const body = b64({ accountId: "local-check", email: "emanuel.gomes@montebravo.com.br", displayName: "Check", isAdmin: true, allowedSquads: ["*"], iat: now, exp: now + 3600 });
const sig = crypto.createHmac("sha256", process.env.JWT_SECRET).update(`${head}.${body}`).digest("base64url");

const browser = await puppeteer.launch({ headless: true });
try {
  for (const width of [1280]) {
    const page = await browser.newPage();
    await page.setViewport({ width, height: 1000 });
    await page.setCookie({ name: "auth-token", value: `${head}.${body}.${sig}`, domain: "localhost", path: "/" });
    await page.goto(`http://localhost:3000/dashboard/${slug}?view=bordo`, { waitUntil: "networkidle2", timeout: 240000 });
    await page.waitForSelector('select[aria-label="Filtrar o Burndown por colaborador"]', { timeout: 240000 });
    if (mode === "hours") { await page.click('button[role="switch"]'); await page.waitForFunction(() => document.querySelector('button[role="switch"]')?.getAttribute("aria-checked") === "true"); await new Promise((r) => setTimeout(r, 12000)); }
    await new Promise((r) => setTimeout(r, 4000));
    const card = await page.evaluateHandle(() => {
      const sel = document.querySelector('select[aria-label="Filtrar o Burndown por colaborador"]');
      let el = sel;
      while (el && !el.className?.toString().includes("theme-section")) el = el.parentElement;
      return el ?? sel.parentElement;
    });
    const info = await page.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const over = [...el.querySelectorAll("*")].filter((c) => c.getBoundingClientRect().right > r.right + 1).map((c) => c.tagName + "." + c.className.toString().slice(0, 30));
      const opts = [...document.querySelectorAll('select[aria-label="Filtrar o Burndown por colaborador"] option')].map((o) => o.textContent);
      return { cardRight: r.right, overflow: over.slice(0, 5), options: opts };
    }, card);
    console.log(width, JSON.stringify(info));
    await card.asElement().screenshot({ path: `${out}-${width}.png` });
    await page.close();
  }
} finally {
  await browser.close();
}
