// Com colaborador selecionado o Burndown fica em horas e a chave travada; "Time todo" volta para cards.
//   node --env-file=.env scripts/check-burndown-person-hours.mjs <slug>
import crypto from "node:crypto";
import puppeteer from "puppeteer";

const slug = process.argv[2] ?? "renda-fixa";
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const now = Math.floor(Date.now() / 1000);
const head = b64({ alg: "HS256", typ: "JWT" });
const body = b64({ accountId: "local-check", email: "emanuel.gomes@montebravo.com.br", displayName: "Check", isAdmin: true, allowedSquads: ["*"], iat: now, exp: now + 3600 });
const sig = crypto.createHmac("sha256", process.env.JWT_SECRET).update(`${head}.${body}`).digest("base64url");
const SEL = 'select[aria-label="Filtrar o Burndown por colaborador"]';
const SW = 'button[role="switch"]';

const browser = await puppeteer.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 1000 });
  await page.setCookie({ name: "auth-token", value: `${head}.${body}.${sig}`, domain: "localhost", path: "/" });
  const modes = [];
  page.on("request", (r) => { if (r.url().includes("/api/burndown/")) modes.push(new URL(r.url()).searchParams.get("mode") ?? "cards"); });
  await page.goto(`http://localhost:3000/dashboard/${slug}?view=bordo`, { waitUntil: "networkidle2", timeout: 240000 });
  await page.waitForSelector(SEL, { timeout: 240000 });
  const sw = () => page.$eval(SW, (b) => ({ checked: b.getAttribute("aria-checked"), disabled: b.disabled }));
  console.log("inicio:", JSON.stringify(await sw()));

  const first = await page.$eval(SEL, (s) => [...s.options].find((o) => o.value !== "")?.value);
  await page.select(SEL, first);
  await new Promise((r) => setTimeout(r, 1500));
  console.log("pessoa:", JSON.stringify(await sw()));
  await page.click(SW).catch(() => undefined); // clique não pode desligar
  await new Promise((r) => setTimeout(r, 1000));
  console.log("pessoa apos clique:", JSON.stringify(await sw()));

  await page.select(SEL, "");
  await new Promise((r) => setTimeout(r, 1500));
  console.log("time todo:", JSON.stringify(await sw()));
  console.log("modos pedidos a API:", modes.join(","));
} finally {
  await browser.close();
}
