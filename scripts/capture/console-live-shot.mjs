/**
 * console-rollback-live.png (WS12b): the ai_live_demo incident view after the REAL-LLM
 * guardrail rollback — viewer token (read-only badge), dark theme, 1280x720 @ dpr 2.
 * Run AFTER hero.mjs --live completes (the feature is intentionally left rolled back).
 *
 * Usage: node console-live-shot.mjs
 */
import path from "node:path";
import { mkdirSync } from "node:fs";
import {
  ASSETS_DIR,
  connectConsole,
  launchEdge,
  loadEnv,
  requireEnv,
} from "./lib/shared.mjs";

const BASE = "https://reins-control.fly.dev";
const FEATURE = "ai_live_demo";

async function main() {
  const env = loadEnv();
  requireEnv(env, ["REINS_VIEWER_TOKEN"]);
  mkdirSync(ASSETS_DIR, { recursive: true });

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

  // The live run's runs may be older than the default 60-min window by the time this
  // screenshot is taken; widen to the API max (1440) via route interception — the console
  // code is untouched and the section title honestly reads "last 1440 min".
  await page.route(`**/api/configs/${FEATURE}*`, (route) => {
    const url = new URL(route.request().url());
    url.searchParams.set("window", "1440");
    return route.continue({ url: url.toString() });
  });
  await page.goto(`${BASE}/#/configs/${FEATURE}`, { waitUntil: "domcontentloaded" });
  // Incident view: rolled-back state, breach verdict numbers, rollback in the audit trail.
  await page.waitForSelector('[data-testid="rollout-state"]', { timeout: 30_000 });
  await page.waitForSelector("text=/rollback/i", { timeout: 30_000 });
  await page.waitForSelector('[data-testid="viewer-badge"]', { timeout: 15_000 });
  // Give the stats tables/charts a beat to finish rendering.
  await page.waitForTimeout(2_500);
  const outPath = path.join(ASSETS_DIR, "console-rollback-live.png");
  await page.screenshot({ path: outPath });
  console.log(`saved ${outPath}`);

  await browser.close();
}

await main();
