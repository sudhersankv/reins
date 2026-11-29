/**
 * flagsmith-experiment.png (WS12b run 2): the Flagsmith dashboard experiment results
 * page for the ai_support_bot control-vs-concise experiment — logged in with the
 * Flagsmith admin account, 1280x720 @ deviceScaleFactor 2.
 *
 * Usage: node flagsmith-experiment-shot.mjs [experimentId]
 */
import path from "node:path";
import { mkdirSync } from "node:fs";
import {
  ASSETS_DIR,
  launchEdge,
  loadEnv,
  requireEnv,
  sleep,
} from "./lib/shared.mjs";

const EXPERIMENT_ID = process.argv[2] ?? "8";

async function main() {
  const env = loadEnv();
  requireEnv(env, [
    "FLAGSMITH_URL",
    "FLAGSMITH_PROJECT_ID",
    "FLAGSMITH_ENV_DEV_CLIENT_KEY",
    "FLAGSMITH_ADMIN_EMAIL",
    "FLAGSMITH_ADMIN_PASSWORD",
  ]);
  mkdirSync(ASSETS_DIR, { recursive: true });
  const base = env.FLAGSMITH_URL.replace(/\/$/, "");
  const projectId = env.FLAGSMITH_PROJECT_ID;
  const envKey = env.FLAGSMITH_ENV_DEV_CLIENT_KEY;

  const browser = await launchEdge();
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();

  // Log in to the Flagsmith dashboard.
  await page.goto(`${base}/login`, { waitUntil: "domcontentloaded" });
  await page.locator('input[type="email"], input[name="email"]').first().fill(env.FLAGSMITH_ADMIN_EMAIL);
  await page.locator('input[type="password"]').first().fill(env.FLAGSMITH_ADMIN_PASSWORD);
  await page.getByRole("button", { name: /log in|sign in/i }).click();
  await page.waitForURL((url) => !url.pathname.includes("login"), { timeout: 30_000 });

  // Open the experiment results page.
  const url = `${base}/project/${projectId}/environment/${envKey}/experiments/${EXPERIMENT_ID}`;
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => {});
  // Wait for something result-shaped: variant names, metric name or a chart.
  await page
    .waitForSelector("text=/concise|control|quality|conversion/i", { timeout: 30_000 })
    .catch(() => {});
  await sleep(3_000);
  const outPath = path.join(ASSETS_DIR, "flagsmith-experiment.png");
  await page.screenshot({ path: outPath });
  console.log(`saved ${outPath} (${page.url()})`);

  await browser.close();
}

await main();
