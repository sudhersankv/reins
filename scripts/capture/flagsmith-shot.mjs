/**
 * Screenshot the Flagsmith dashboard feature list (Development) with the `unhealthy`
 * tag on ai_hero_demo after the guard's rollback. Standalone or imported by hero.mjs.
 *
 * Usage: node flagsmith-shot.mjs
 */
import path from "node:path";
import { mkdirSync } from "node:fs";
import { ASSETS_DIR, launchEdge, loadEnv, requireEnv } from "./lib/shared.mjs";

const FLAGSMITH_BASE = "https://reins-flagsmith.fly.dev";

/**
 * Screenshot a feature's Health tab ("Unhealthy Events" with the guardrail reason the
 * webhook posted). Feature name via argv[2] or FEATURE env (default ai_hero_demo);
 * output suffix via argv[3] (default "unhealthy").
 */
export async function captureFlagsmithUnhealthy(
  env,
  { feature, outName = "flagsmith-unhealthy.png", tab = "health" } = {},
) {
  const FEATURE = feature ?? env.FEATURE ?? "ai_hero_demo";
  requireEnv(env, [
    "FLAGSMITH_ADMIN_EMAIL",
    "FLAGSMITH_ADMIN_PASSWORD",
    "FLAGSMITH_PROJECT_ID",
    "FLAGSMITH_ENV_DEV_CLIENT_KEY",
  ]);
  mkdirSync(ASSETS_DIR, { recursive: true });
  const browser = await launchEdge();
  const log = console.log;
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.goto(`${FLAGSMITH_BASE}/login`, { waitUntil: "domcontentloaded" });
    // Self-hosted Flagsmith form: #email (text), #password, submit "Log in".
    const hasForm = await page
      .waitForSelector("#email", { timeout: 15_000 })
      .then(() => true)
      .catch(() => false);
    if (hasForm) {
      await page.locator("#email").fill(env.FLAGSMITH_ADMIN_EMAIL);
      await page.locator("#password").fill(env.FLAGSMITH_ADMIN_PASSWORD);
      await page.locator('button[type="submit"]').click();
      await page.waitForURL((u) => !u.pathname.includes("/login"), { timeout: 30_000 });
      log(`signed in to Flagsmith (${page.url()})`);
    } else {
      log("login form not shown — assuming an existing session");
    }
    const url = `${FLAGSMITH_BASE}/project/${env.FLAGSMITH_PROJECT_ID}/environment/${env.FLAGSMITH_ENV_DEV_CLIENT_KEY}/features`;
    if (tab === "value") {
      // Route-driven panel: resolve the feature id via the Admin API and open it directly.
      requireEnv(env, ["FLAGSMITH_ADMIN_API_KEY", "FLAGSMITH_API_URL"]);
      const apiUrl = env.FLAGSMITH_API_URL.replace(/\/?$/, "/");
      const res = await fetch(
        `${apiUrl}projects/${env.FLAGSMITH_PROJECT_ID}/features/?search=${FEATURE}`,
        { headers: { authorization: `Api-Key ${env.FLAGSMITH_ADMIN_API_KEY}` } },
      );
      const data = await res.json();
      const feat = (data.results ?? data).find((f) => f.name === FEATURE);
      if (!feat) throw new Error(`feature ${FEATURE} not found via Admin API`);
      await page.goto(`${url}?feature=${feat.id}&tab=value`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("text=Control Value", { timeout: 30_000 });
      await page.waitForSelector("text=Variation Value", { timeout: 30_000 });
      await page.waitForSelector("text=Environment Weight", { timeout: 30_000 });
      // Let the slide-in transition finish before shooting (animation, not data).
      await page.waitForTimeout(1500);
      const out = path.join(ASSETS_DIR, outName);
      await page.screenshot({ path: out });
      log(`saved ${out}`);
      return;
    }
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(`text=${FEATURE}`, { timeout: 45_000 });

    const nameSpan = page.locator("span", { hasText: new RegExp(`^${FEATURE}$`) }).first();
    await nameSpan.scrollIntoViewIfNeeded();
    await nameSpan.click();
    // Feature Health surfaces on the feature's Health tab (not as a list chip).
    await page.waitForSelector("text=/^Health$/", { timeout: 15_000 });
    await page.locator("button, a, div", { hasText: /^Health$/ }).first().click();
    await page.waitForSelector("text=Unhealthy Events", { timeout: 20_000 });
    await page.waitForSelector("text=/guardrail/i", { timeout: 20_000 });
    const out = path.join(ASSETS_DIR, outName);
    await page.screenshot({ path: out });
    log(`saved ${out}`);
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const env = loadEnv();
  const [feature, outName, tab] = process.argv.slice(2);
  await captureFlagsmithUnhealthy(env, {
    ...(feature ? { feature } : {}),
    ...(outName ? { outName } : {}),
    ...(tab ? { tab } : {}),
  });
}
