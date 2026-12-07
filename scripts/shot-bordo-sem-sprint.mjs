// Squad sem sprint concluída: abre a Visão Geral (deve ir para o Computador de Bordo) e tira print do topo.
//   node --env-file=.env scripts/shot-bordo-sem-sprint.mjs fundos <saida-sem-extensao>
import crypto from "node:crypto";
import puppeteer from "puppeteer";

const [slug = "fundos", out = "bordo-sem-sprint"] = process.argv.slice(2);
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const now = Math.floor(Date.now() / 1000);
const head = b64({ alg: "HS256", typ: "JWT" });
const body = b64({ accountId: "local-check", email: "emanuel.gomes@montebravo.com.br", displayName: "Check", isAdmin: true, allowedSquads: ["*"], iat: now, exp: now + 3600 });
const sig = crypto.createHmac("sha256", process.env.JWT_SECRET).update(`${head}.${body}`).digest("base64url");

const browser = await puppeteer.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 1100 });
  await page.setCookie({ name: "auth-token", value: `${head}.${body}.${sig}`, domain: "localhost", path: "/" });
  await page.goto(`http://localhost:3000/dashboard/${slug}`, { waitUntil: "networkidle2", timeout: 300000 });
  await new Promise((r) => setTimeout(r, 8000));
  const info = await page.evaluate(() => ({
    url: location.pathname + location.search,
    tabs: [...document.querySelectorAll("nav[aria-label='Visão da squad'] > *")].map((t) => `${t.textContent.trim()}${t.getAttribute("aria-disabled") === "true" ? " (apagada)" : t.getAttribute("aria-current") ? " (ativa)" : ""}`),
    sections: [...document.querySelectorAll("h3")].map((h) => h.textContent.trim()).slice(0, 8),
  }));
  console.log(JSON.stringify(info));
  await page.screenshot({ path: `${out}.png`, clip: { x: 0, y: 0, width: 1440, height: 1100 } });
} finally {
  await browser.close();
}
