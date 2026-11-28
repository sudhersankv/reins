/**
 * Langfuse screenshots (WS15): proof the integration is real, on screen.
 * Logs into the self-hosted Langfuse UI with the admin account (local Edge, no download),
 * then captures, at 1280x720 @ deviceScaleFactor 2:
 *   - docs/assets/langfuse-traces.png         traces list (ai_support_bot runs, variant tags)
 *   - docs/assets/langfuse-prompt-versions.png the support_bot prompt with its versions
 * Secrets come from the repo-root .env.local and are never printed.
 */
import path from "node:path";
import { ASSETS_DIR, launchEdge, loadEnv, requireEnv, sleep } from "./lib/shared.mjs";

const env = loadEnv();
requireEnv(env, [
  "LANGFUSE_BASE_URL",
  "LANGFUSE_PUBLIC_KEY",
  "LANGFUSE_SECRET_KEY",
  "LANGFUSE_ADMIN_EMAIL",
  "LANGFUSE_ADMIN_PASSWORD",
]);

const baseUrl = env.LANGFUSE_BASE_URL.replace(/\/$/, "");

/** Public-API helper (basic auth), used to discover the project id for UI URLs. */
async function publicApi(pathname) {
  const res = await fetch(`${baseUrl}${pathname}`, {
    headers: {
      authorization:
        "Basic " + Buffer.from(`${env.LANGFUSE_PUBLIC_KEY}:${env.LANGFUSE_SECRET_KEY}`).toString("base64"),
    },
  });
  if (!res.ok) throw new Error(`langfuse ${pathname} -> ${res.status}`);
  return res.json();
}

async function login(page) {
  await page.goto(`${baseUrl}/auth/sign-in`, { waitUntil: "domcontentloaded" });
  await page.getByLabel(/email/i).fill(env.LANGFUSE_ADMIN_EMAIL);
  await page.locator('input[type="password"]').fill(env.LANGFUSE_ADMIN_PASSWORD);
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  // Landing page redirects into the project; wait until we are past the sign-in page.
  await page.waitForURL((url) => !url.pathname.startsWith("/auth"), { timeout: 30_000 });
}

async function main() {
  const projects = await publicApi("/api/public/projects");
  const projectId = projects.data?.[0]?.id;
  if (!projectId) throw new Error("no Langfuse project visible to the API keys");

  const browser = await launchEdge();
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  await login(page);

  // --- traces: open one ai_support_bot trace (fresh id from the API) so the
  // variant tags, linked prompt version and quality score are legible ---
  const gens = await publicApi("/api/public/observations?type=GENERATION&limit=20");
  const gen = (gens.data ?? []).find(
    (g) => g.metadata?.reins_feature === "ai_support_bot" && g.traceId,
  );
  if (!gen) throw new Error("no ai_support_bot generation found for the trace screenshot");
  const traceUrl = `${baseUrl}/project/${projectId}/traces/${gen.traceId}`;
  await page.goto(traceUrl, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => {});
  await sleep(3_000);
  await page.screenshot({ path: path.join(ASSETS_DIR, "langfuse-traces.png") });
  console.log("saved docs/assets/langfuse-traces.png");

  // --- prompt versions ---
  const promptUrl = `${baseUrl}/project/${projectId}/prompts/support_bot`;
  await page.goto(promptUrl, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => {});
  await sleep(2_000);
  await page.screenshot({ path: path.join(ASSETS_DIR, "langfuse-prompt-versions.png") });
  console.log("saved docs/assets/langfuse-prompt-versions.png");

  await browser.close();
}

main().catch((err) => {
  console.error(`langfuse-shots failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
