/** Local-build verification shot: my uncommitted console against the live API (WS follow-up). */
import path from "node:path";
import { connectConsole, launchEdge, loadEnv, requireEnv } from "./lib/shared.mjs";

const env = loadEnv();
requireEnv(env, ["REINS_VIEWER_TOKEN"]);
const BASE = "http://localhost:5173";

const browser = await launchEdge();
const context = await browser.newContext({
  viewport: { width: 1280, height: 720 },
  deviceScaleFactor: 2,
});
await context.addInitScript((theme) => {
  localStorage.setItem("reins.theme", theme);
  document.documentElement.dataset.theme = theme;
}, "dark");
const page = await context.newPage();
await connectConsole(page, { baseUrl: BASE, token: env.REINS_VIEWER_TOKEN, actor: "judge" });
await page.route("**/api/configs/ai_hero_demo*", (route) => {
  const url = new URL(route.request().url());
  url.searchParams.set("window", "1440");
  return route.continue({ url: url.toString() });
});
await page.goto(`${BASE}/#/configs/ai_hero_demo`, { waitUntil: "domcontentloaded" });
await page.waitForSelector('[data-testid="rollout-state"]', { timeout: 30_000 });
await page.waitForSelector('[data-testid="verdict-at-rollback"]', { timeout: 30_000 });
await page.waitForSelector('[data-testid="incident-note"]', { timeout: 15_000 });
await page.screenshot({ path: path.join("hero-video-tmp", "local-incident.png") });
console.log("saved hero-video-tmp/local-incident.png");
await browser.close();
