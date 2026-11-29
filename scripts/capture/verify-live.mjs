// Screenshots the deployed presentation page and the one-click read-only console entry.
import { chromium } from "playwright-core";

const BASE = process.env.REINS_URL ?? "https://reins-control.fly.dev";
const OUT = process.env.OUT_DIR ?? "C:/Users/kvsud/AppData/Local/Temp/opencode/ui-review";

const browser = await chromium.launch({ channel: "msedge" });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));

await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
await page.screenshot({ path: `${OUT}/live-landing-1280.png` });

await page.goto(`${BASE}/#/console?demo=1`, { waitUntil: "networkidle" });
await page.getByText("ai_live_demo").first().waitFor({ timeout: 20_000 });
// Rolled-back rows fetch their breach numbers after the list renders.
await page.getByText(/answer quality 0\.\d+ vs/).first().waitFor({ timeout: 20_000 }).catch(() => {});
await page.screenshot({ path: `${OUT}/live-console-list-1280.png` });

await page.goto(`${BASE}/#/console/ai_live_demo`, { waitUntil: "networkidle" });
await page.getByText("Guardrail breach").first().waitFor({ timeout: 20_000 });
await page.screenshot({ path: `${OUT}/live-console-detail-1280.png` });

const og = await page.request.get(`${BASE}/og-card.png`);
console.log(JSON.stringify({ errors, ogStatus: og.status(), ogType: og.headers()["content-type"] }));
await browser.close();
