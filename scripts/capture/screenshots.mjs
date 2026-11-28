/**
 * README screenshots (WS13): logs into the LIVE console with the VIEWER token
 * (actor "judge"), dark theme, 1280×720 @ deviceScaleFactor 2.
 *
 *   docs/assets/console-list.png           configs list (ai_guard_demo unhealthy)
 *   docs/assets/console-rollback.png       ai_guard_demo detail (rolled-back, real data)
 *   docs/assets/console-rollback-light.png same, light theme
 *
 * Usage: node screenshots.mjs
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

  // --- list page (wait for real data + the read-only badge, no fixed sleeps)
  await page.waitForSelector("text=ai_hero_demo", { timeout: 30_000 });
  await page.waitForSelector('[data-testid="viewer-badge"]', { timeout: 15_000 });
  const listPath = path.join(ASSETS_DIR, "console-list.png");
  await page.screenshot({ path: listPath });
  console.log(`saved ${listPath}`);

  // --- ai_hero_demo detail (rolled back incident): the hero run's runs are older than
  // the default 60-min window, so widen it to the API max (1440) via route interception —
  // the console code stays untouched and the section title honestly reads "last 1440 min".
  await page.route("**/api/configs/ai_hero_demo*", (route) => {
    const url = new URL(route.request().url());
    url.searchParams.set("window", "1440");
    return route.continue({ url: url.toString() });
  });
  await page.goto(`${BASE}/#/configs/ai_hero_demo`, { waitUntil: "domcontentloaded" });
  // Incident view: rolled-back badge, breach verdict with reason numbers, audit rollback.
  await page.waitForSelector('[data-testid="rollout-state"]', { timeout: 30_000 });
  await page.waitForSelector("text=/quality 0\\.4/", { timeout: 30_000 });
  await page.waitForSelector("text=/Automatic rollback applied|rollback_applied/", {
    timeout: 30_000,
  });
  await page.waitForSelector('[data-testid="viewer-badge"]', { timeout: 15_000 });
  const darkPath = path.join(ASSETS_DIR, "console-rollback.png");
  await page.screenshot({ path: darkPath });
  console.log(`saved ${darkPath}`);

  // --- light theme variant: set theme directly (the boot init script pins dark on every
  // navigation, so a reload would flip it back). React only touches dataset.theme at
  // boot/toggle, so this persists; one rAF lets the new tokens paint.
  await page.evaluate(() => {
    localStorage.setItem("reins.theme", "light");
    document.documentElement.dataset.theme = "light";
  });
  await page.waitForFunction(
    () =>
      document.documentElement.dataset.theme === "light" &&
      new Promise((resolve) => requestAnimationFrame(() => resolve(true))),
  );
  const lightPath = path.join(ASSETS_DIR, "console-rollback-light.png");
  await page.screenshot({ path: lightPath });
  console.log(`saved ${lightPath}`);

  await browser.close();
}

await main();
