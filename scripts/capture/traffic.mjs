/**
 * Hero traffic generator (WS13): drives ~6 rps of support-bot-style runs against the
 * `ai_hero_demo` flag through the REAL reins SDK (packages/sdk/dist), so the control
 * service's collector and Flagsmith events see exactly what production would see.
 *
 * D10 story: the candidate is cheaper (×0.25) and faster (×0.6) but quietly worse
 * (quality ~0.45 vs control ~0.9), with zero errors — only the quality guardrail trips.
 *
 * Usage: node traffic.mjs [--rps 6] [--users 400] [--minutes 15] [--seed 42]
 * Stops on SIGINT/SIGTERM (hero.mjs kills it after the rollback).
 */
import { parseArgs } from "node:util";
import path from "node:path";
import { createReins, gitPrompts } from "../../packages/sdk/dist/index.js";
import { loadEnv, requireEnv, REPO_ROOT } from "./lib/shared.mjs";
import { HERO_CONTROL } from "./ensure-hero-feature.mjs";

const args = parseArgs({
  options: {
    rps: { type: "string", default: "6" },
    users: { type: "string", default: "400" },
    minutes: { type: "string", default: "15" },
    seed: { type: "string", default: "42" },
  },
  strict: true,
});
const RPS = Number(args.values.rps);
const USERS = Number(args.values.users);
const MINUTES = Number(args.values.minutes);
const SEED = Number(args.values.seed);

// Deterministic PRNG (mulberry32) so runs are reproducible.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(SEED);

/** Simulated outcome per variant — the mock LLM's character, minus the wall-clock sleep. */
function simulate(variant) {
  if (variant === "candidate") {
    return {
      latencyMs: Math.round(240 + rand() * 40),
      costUsd: 0.0001,
      score: Math.round((0.4 + rand() * 0.1) * 1000) / 1000,
      inputTokens: 780 + Math.round(rand() * 80),
      outputTokens: 60 + Math.round(rand() * 30),
      error: false,
    };
  }
  return {
    latencyMs: Math.round(380 + rand() * 80),
    costUsd: 0.0004,
    score: Math.round((0.87 + rand() * 0.06) * 1000) / 1000,
    inputTokens: 780 + Math.round(rand() * 80),
    outputTokens: 120 + Math.round(rand() * 40),
    error: false,
  };
}

async function main() {
  const env = loadEnv();
  requireEnv(env, ["FLAGSMITH_ENV_DEV_SERVER_KEY", "REINS_COLLECTOR_KEY"]);

  const reins = createReins({
    flagsmith: {
      environmentKey: env.FLAGSMITH_ENV_DEV_SERVER_KEY,
      ...(env.FLAGSMITH_API_URL ? { apiUrl: env.FLAGSMITH_API_URL } : {}),
      ...(env.FLAGSMITH_EVENTS_URL ? { eventsUrl: env.FLAGSMITH_EVENTS_URL } : {}),
    },
    prompts: gitPrompts({ dir: path.join(REPO_ROOT, "examples", "support-bot", "prompts") }),
    defaults: {
      hero_demo: {
        model: HERO_CONTROL.model,
        prompt: HERO_CONTROL.prompt,
        params: { ...HERO_CONTROL.params },
      },
    },
    collector: { url: "https://reins-control.fly.dev", apiKey: env.REINS_COLLECTOR_KEY },
  });

  // Sticky sessions: each identity keeps a session for ~10 runs, then rotates —
  // a conversation never flips variant mid-way (SDK session cache).
  const sessions = new Map();
  let done = 0;
  let errors = 0;
  const byVariant = new Map();
  const startedAt = Date.now();

  const tick = async () => {
    const identity = `user_${1 + Math.floor(rand() * USERS)}`;
    let sess = sessions.get(identity);
    if (!sess || sess.left <= 0) {
      sess = { id: `conv_${identity}_${Math.floor(rand() * 1e6)}`, left: 5 + Math.floor(rand() * 10) };
      sessions.set(identity, sess);
    }
    sess.left -= 1;
    try {
      const cfg = await reins.get("hero_demo", { identity, sessionId: sess.id });
      const outcome = simulate(cfg.variant);
      const run = cfg.startRun();
      await run.end(outcome);
      byVariant.set(cfg.variant, (byVariant.get(cfg.variant) ?? 0) + 1);
      done += 1;
    } catch (err) {
      errors += 1;
      console.error(`run failed: ${err.message}`);
    }
  };

  console.log(
    `hero traffic: ${RPS} rps across ${USERS} identities for up to ${MINUTES} min (seed ${SEED})`,
  );
  const interval = setInterval(() => void tick(), 1000 / RPS);
  const summary = setInterval(() => {
    const parts = [...byVariant.entries()].map(([v, n]) => `${v}=${n}`).join(" ");
    console.log(`[${((Date.now() - startedAt) / 1000).toFixed(0)}s] runs=${done} errors=${errors} ${parts}`);
  }, 15_000);

  const stop = async () => {
    clearInterval(interval);
    clearInterval(summary);
    await reins.flush();
    await reins.close();
    console.log(`traffic stopped: ${done} runs, ${errors} errors`);
    process.exit(0);
  };
  process.on("SIGINT", () => void stop());
  process.on("SIGTERM", () => void stop());
  setTimeout(() => void stop(), MINUTES * 60_000);
}

await main();
