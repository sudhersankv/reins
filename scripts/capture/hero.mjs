/**
 * Hero capture (WS13): records the full guardrail-rollback story LIVE on the console,
 * end to end, as a 1280×720 webm — plus the Flagsmith "unhealthy" dashboard screenshot.
 *
 * Flow:
 *   1. Recover any leftover rollout on ai_hero_demo (resolve/rollback ladder).
 *   2. ensure-hero-feature with weight reset (repeatable runs).
 *   3. Open the console (ADMIN token, actor "demo") on the ai_hero_demo detail page,
 *      recording video.
 *   4. Create + start a rollout (steps 5/25/50/100, window 5 min, minRuns 30).
 *   5. Spawn traffic.mjs (~6 rps, ~400 identities, real reins SDK).
 *   6. Wait until the audit trail shows the automatic rollback (timeout 12 min),
 *      hold 10 s, stop. Kill traffic. Save docs/assets/hero-raw.webm and
 *      docs/assets/hero-events.json (timestamps for the video editor).
 *   7. Screenshot the Flagsmith dashboard feature list with the `unhealthy` tag.
 *
 * Usage: node hero.mjs   (expect ~4–8 minutes)
 */
import { spawn } from "node:child_process";
import { mkdirSync, copyFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { ensureHeroFeature, HERO_FEATURE } from "./ensure-hero-feature.mjs";
import { ensureLiveFeature, LIVE_FEATURE } from "./ensure-live-feature.mjs";
import { captureFlagsmithUnhealthy } from "./flagsmith-shot.mjs";
import {
  ASSETS_DIR,
  connectConsole,
  controlApi,
  launchEdge,
  loadEnv,
  REPO_ROOT,
  requireEnv,
  sleep,
} from "./lib/shared.mjs";

const args = parseArgs({
  options: {
    /** Feature to demo. Default ai_hero_demo (mock). */
    feature: { type: "string" },
    /** WS12b: real-LLM run on ai_live_demo via the support-bot simulator. */
    live: { type: "boolean", default: false },
  },
  strict: true,
});
const LIVE = args.values.live;
const FEATURE = LIVE ? LIVE_FEATURE : (args.values.feature ?? HERO_FEATURE);

const here = path.dirname(fileURLToPath(import.meta.url));
const BASE = "https://reins-control.fly.dev";
const VIDEO_TMP = path.join(here, "hero-video-tmp");
const ENV = "Development";

/** List-price estimates for the live run's cost metrics (public vendor list prices). */
const LIVE_LLM_PRICES = JSON.stringify({
  "claude-sonnet-5-5": [3, 15],
  "claude-haiku-4-5": [1, 5],
  "gpt-5-4-mini": [0.25, 2],
});

/** Bring the demo feature back to a clean slate: no active rollout, feature healthy, weight 0. */
async function recoverPreviousRun(api, log) {
  let detail;
  try {
    detail = await api.getConfig(FEATURE, ENV);
  } catch (err) {
    if (String(err.message).includes("404")) {
      log("feature not found yet — nothing to recover");
      return;
    }
    throw err;
  }
  let rollout = detail.rollout;
  if (!rollout) {
    // A rolled_back rollout is non-blocking, so the detail endpoint hides it — find its
    // id in the audit trail and resolve it to clear the unhealthy tag.
    const withRollout = detail.audit.find((a) => a.rolloutId);
    if (withRollout) {
      const full = await api.getRollout(withRollout.rolloutId);
      rollout = full.rollout;
    }
  }
  if (!rollout) {
    log("no previous rollout found");
    return;
  }
  log(`previous rollout ${rollout.id} is "${rollout.state}" — recovering`);
  const ladder = {
    draft: ["start", "rollback", "resolve"], // drafts can't roll back; walk the long way
    canary: ["rollback", "resolve"],
    ramp: ["rollback", "resolve"],
    full: ["rollback", "resolve"],
    paused: ["rollback", "resolve"],
    rolled_back: ["resolve"],
    done: [],
  }[rollout.state];
  for (const action of ladder) {
    const res = await api.action(rollout.id, action);
    log(`  ${action} -> ${res.rollout.state}`);
    await sleep(2000); // let side effects settle between transitions
  }
}

async function main() {
  const env = loadEnv();
  requireEnv(env, [
    "REINS_ADMIN_TOKEN",
    "REINS_COLLECTOR_KEY",
    "FLAGSMITH_ADMIN_API_KEY",
    "FLAGSMITH_PROJECT_ID",
    "FLAGSMITH_ENV_DEV_CLIENT_KEY",
    "FLAGSMITH_ENV_DEV_SERVER_KEY",
    "FLAGSMITH_ADMIN_EMAIL",
    "FLAGSMITH_ADMIN_PASSWORD",
    ...(LIVE ? ["LLM_BASE_URL", "LLM_API_KEY"] : []),
  ]);
  mkdirSync(ASSETS_DIR, { recursive: true });
  mkdirSync(VIDEO_TMP, { recursive: true });

  const api = controlApi({ token: env.REINS_ADMIN_TOKEN, actor: "demo" });
  const events = { feature: FEATURE, environment: ENV, mode: LIVE ? "live" : "mock" };

  // 1–2. Clean slate.
  await recoverPreviousRun(api, console.log);
  if (LIVE) {
    await ensureLiveFeature(env, { resetWeight: true });
  } else {
    await ensureHeroFeature(env, { resetWeight: true });
  }

  // 3. Browser + video, console on the hero detail page.
  const browser = await launchEdge();
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    recordVideo: { dir: VIDEO_TMP, size: { width: 1280, height: 720 } },
  });
  await context.addInitScript((theme) => {
    localStorage.setItem("reins.theme", theme);
    document.documentElement.dataset.theme = theme;
  }, "dark");
  const page = await context.newPage();
  await connectConsole(page, { baseUrl: BASE, token: env.REINS_ADMIN_TOKEN, actor: "demo" });
  await page.goto(`${BASE}/#/configs/${FEATURE}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(`text=${FEATURE}`, { timeout: 30_000 });

  // 4. Create + start the rollout (recorded on screen: the page polls every 3 s).
  //    Live mode: bigger steps and smaller min-runs, shaped for a rate-limited gateway.
  const created = await api.createRollout(FEATURE, {
    env: ENV,
    candidateKey: "candidate",
    steps: LIVE ? [20, 50, 100] : [5, 25, 50, 100],
    windowMinutes: 5,
    thresholds: LIVE ? { minRuns: 15, minScoredRuns: 15 } : { minRuns: 30, minScoredRuns: 30 },
  });
  const rolloutId = created.rollout.id;
  const started = await api.action(rolloutId, "start");
  events.rolloutId = rolloutId;
  events.startedAt = new Date().toISOString();
  console.log(`rollout ${rolloutId} started at ${events.startedAt} (state ${started.rollout.state})`);

  // 5. Traffic. Mock: the fake-outcome generator. Live: the support-bot simulator
  //    against the real LLM gateway (retry-hardened, judge = gpt-5-4-mini).
  const simDir = path.join(REPO_ROOT, "examples", "support-bot");
  const traffic = LIVE
    ? spawn(
        process.execPath,
        [
          `--env-file-if-exists=${path.join(REPO_ROOT, ".env.local")}`,
          "--import",
          "tsx",
          path.join(simDir, "src", "simulate.ts"),
          "--users", "150",
          "--rps", "1",
          "--minutes", "16",
          "--seed", "42",
          "--config-key", "live_demo",
          "--max-in-flight", "4",
          "--summary-interval", "30",
        ],
        {
          stdio: ["ignore", "inherit", "inherit"],
          cwd: simDir,
          env: {
            ...process.env,
            LLM_MODE: "live",
            JUDGE_MODEL: "gpt-5-4-mini",
            LLM_PRICES: LIVE_LLM_PRICES,
            PROMPT_STORE: "git",
          },
        },
      )
    : spawn(process.execPath, [path.join(here, "traffic.mjs")], {
        stdio: ["ignore", "inherit", "inherit"],
      });
  traffic.on("error", (err) => console.error(`traffic spawn failed: ${err.message}`));

  // 6. Watch the API until the rollback lands (authoritative), and the page shows it.
  const deadline = Date.now() + (LIVE ? 16 : 12) * 60_000;
  let firstCandidateRunsAt = null;
  let breachAt = null;
  let rollbackAt = null;
  try {
    while (Date.now() < deadline) {
      await sleep(5000);
      const detail = await api.getConfig(FEATURE, ENV);
      const candidateStats = detail.stats?.candidate;
      if (firstCandidateRunsAt === null && candidateStats && candidateStats.runs > 0) {
        firstCandidateRunsAt = new Date().toISOString();
        console.log(`first candidate runs at ${firstCandidateRunsAt}`);
      }
      const actions = detail.audit.map((a) => a.action);
      if (breachAt === null && actions.includes("breach")) {
        breachAt = new Date().toISOString();
        console.log(`breach at ${breachAt}`);
      }
      if (actions.includes("rollback_applied")) {
        rollbackAt = new Date().toISOString();
        console.log(`rollback applied at ${rollbackAt}`);
        break;
      }
    }
    if (rollbackAt === null) throw new Error("timeout: no rollback_applied within 12 minutes");

    // The page polls every 3 s; wait until the audit trail renders the rollback.
    await page.waitForSelector("text=/Automatic rollback applied|rollback_applied/", {
      timeout: 30_000,
    });
    console.log("rollback visible on screen — holding 10 s");
    await page.waitForTimeout(10_000); // intentional hold for the cut
  } finally {
    traffic.kill("SIGTERM");
    await sleep(2000);
    if (!traffic.killed) traffic.kill("SIGKILL");
  }

  // 7. Finalize the video.
  const video = page.video();
  await context.close();
  const videoPath = await video.path();
  const rawOut = path.join(ASSETS_DIR, LIVE ? "hero-live.webm" : "hero-raw.webm");
  copyFileSync(videoPath, rawOut);
  console.log(`saved ${rawOut}`);
  await browser.close();

  events.firstCandidateRunsAt = firstCandidateRunsAt;
  events.breachAt = breachAt;
  events.rollbackAppliedAt = rollbackAt;
  events.durations = {
    startToFirstCandidateRunsS: secondsBetween(events.startedAt, firstCandidateRunsAt),
    startToBreachS: secondsBetween(events.startedAt, breachAt),
    startToRollbackS: secondsBetween(events.startedAt, rollbackAt),
  };
  const eventsPath = path.join(ASSETS_DIR, LIVE ? "hero-live-events.json" : "hero-events.json");
  writeFileSync(eventsPath, JSON.stringify(events, null, 2));
  console.log(`saved ${eventsPath}`);

  // 8. Flagsmith dashboard: unhealthy tag (mock mode only; the live run takes its own
  //    console screenshot afterwards and leaves ai_live_demo rolled back).
  if (!LIVE) {
    await captureFlagsmithUnhealthy(env);
  }

  console.log(`hero capture complete (${LIVE ? "live" : "mock"} mode)`);
}

function secondsBetween(a, b) {
  if (!a || !b) return null;
  return Math.round((new Date(b).getTime() - new Date(a).getTime()) / 100) / 10;
}

await main();
