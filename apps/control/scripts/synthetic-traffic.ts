/**
 * Synthetic traffic for the WS5 e2e proof (SPEC: real SDK, fake LLM). Uses the real `reins`
 * SDK against the live self-hosted Flagsmith; runs are collected by the deployed
 * reins-control. The fake LLM is deterministic per variant: the candidate scores ~0.45, the
 * control ~0.88, with similar latency/cost and NO errors — so the guard trips on QUALITY only.
 *
 *   npx tsx scripts/synthetic-traffic.ts [--rps 5] [--minutes 12]
 *
 * Many identities, one run each: ~5 % of them land in the candidate while the canary is at
 * 5 %. Stop with Ctrl+C (flushes on exit).
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createReins, gitPrompts } from "reins";
import { loadRepoEnv, need } from "./env.js";

const quietLogger = {
  debug: () => {},
  info: () => {},
  warn: (...args: unknown[]) => console.warn("[sdk]", ...args),
  error: (...args: unknown[]) => console.error("[sdk]", ...args),
};

function arg(name: string, fallback: number): number {
  const idx = process.argv.indexOf(`--${name}`);
  return idx >= 0 ? Number(process.argv[idx + 1]) : fallback;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  const env = await loadRepoEnv();
  const rps = arg("rps", 5);
  const minutes = arg("minutes", 12);
  const jitter = (center: number, spread: number) => center + (Math.random() * 2 - 1) * spread;

  const reins = createReins({
    flagsmith: {
      environmentKey: need(env, "FLAGSMITH_ENV_DEV_SERVER_KEY"),
      apiUrl: need(env, "FLAGSMITH_API_URL"),
      eventsUrl: need(env, "FLAGSMITH_EVENTS_URL"),
    },
    prompts: gitPrompts({
      dir: path.join(path.dirname(fileURLToPath(import.meta.url)), "prompts"),
    }),
    defaults: {
      guard_demo: { model: "demo/control-good", prompt: "guard_demo@1" },
    },
    collector: {
      url: "https://reins-control.fly.dev",
      apiKey: need(env, "REINS_COLLECTOR_KEY"),
    },
    environment: "Development",
    flushIntervalMs: 1_000,
    logger: quietLogger,
  });

  const deadline = Date.now() + minutes * 60_000;
  let runs = 0;
  let candidateRuns = 0;
  console.log(
    `synthetic traffic: ~${rps} rps for ${minutes} min → collector https://reins-control.fly.dev`,
  );

  const interval = 1_000 / rps;
  while (Date.now() < deadline) {
    const tickStart = Date.now();
    // One random identity per run: a fresh coin flip against the current weights.
    const identity = `user_${Math.random().toString(36).slice(2, 10)}`;
    try {
      const cfg = await reins.get("guard_demo", { identity });
      const run = cfg.startRun();
      // Fake LLM: latency similar across variants; quality is the only regression.
      await sleep(jitter(380, 60));
      const isCandidate = cfg.variant === "candidate";
      const score = isCandidate ? jitter(0.45, 0.05) : jitter(0.88, 0.04);
      await run.end({
        inputTokens: 120,
        outputTokens: 60,
        costUsd: 0.0004,
        error: false,
        score: Math.min(1, Math.max(0, score)),
      });
      runs += 1;
      if (isCandidate) {
        candidateRuns += 1;
      }
    } catch (e) {
      console.error("run failed:", String(e));
    }
    if (runs % 50 === 0) {
      console.log(`  …${runs} runs (${candidateRuns} candidate)`);
    }
    const elapsed = Date.now() - tickStart;
    if (elapsed < interval) {
      await sleep(interval - elapsed);
    }
  }

  await reins.flush();
  await reins.close(8_000);
  console.log(`done: ${runs} runs (${candidateRuns} candidate)`);
}

main().catch((e) => {
  console.error(String(e));
  process.exit(1);
});
