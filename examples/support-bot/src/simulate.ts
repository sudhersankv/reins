/**
 * Traffic simulator: generates support conversations at a target rate, judges every
 * answer, correlates thumbs-up feedback with quality, and prints a live per-variant
 * summary — the "watch the candidate quietly get worse" half of the demo.
 *
 * Usage: pnpm --filter support-bot-example simulate -- --users 200 --rps 5 --minutes 10 --seed 42
 *
 * Wall clock is compressed: the mock LLM sleeps sleepScale × its simulated latency
 * (default 0.1), so a 10-minute run takes roughly a minute with realistic proportions.
 */
import { parseArgs } from "node:util";
import { env, PRODUCT } from "./env.js";
import { createBot, type AnswerResult } from "./bot.js";
import { createJudge } from "./judge.js";
import { loadFaq, type FaqEntry } from "./kb.js";
import { createLlm } from "./llm.js";
import { createReinsFromEnv } from "./reins-client.js";
import { parseForceVariant, parseNumericArg } from "./cli.js";
import { int, mulberry32, pick, shuffled } from "./rng.js";
import { fmtMoney, VariantStats } from "./stats.js";

const args = parseArgs({
  options: {
    users: { type: "string", default: "200" },
    rps: { type: "string", default: "5" },
    minutes: { type: "string", default: "10" },
    seed: { type: "string", default: "42" },
    degrade: { type: "string", default: String(env.mockDegradeRate) },
    "sleep-scale": { type: "string", default: "0.1" },
    "summary-interval": { type: "string", default: "10" },
    offline: { type: "boolean", default: false },
    "force-variant": { type: "string" },
    "config-key": { type: "string", default: "support_bot" },
    "max-in-flight": { type: "string" },
  },
  strict: true,
});

const USERS = parseNumericArg("users", args.values.users ?? "200", 1);
const RPS = parseNumericArg("rps", args.values.rps ?? "5", 0.2);
const MINUTES = parseNumericArg("minutes", args.values.minutes ?? "10", 0.05);
const SEED = parseNumericArg("seed", args.values.seed ?? "42");
const DEGRADE = parseNumericArg("degrade", args.values.degrade ?? "0.45", 0);
const SLEEP_SCALE = parseNumericArg("sleep-scale", args.values["sleep-scale"] ?? "0.1", 0);
const SUMMARY_INTERVAL_S = parseNumericArg("summary-interval", args.values["summary-interval"] ?? "10", 2);
const OFFLINE = args.values.offline || process.env.REINS_OFFLINE === "1";
const FORCE_VARIANT = parseForceVariant(args.values["force-variant"]);
const CONFIG_KEY = args.values["config-key"] ?? "support_bot";
const MAX_IN_FLIGHT_OVERRIDE =
  args.values["max-in-flight"] !== undefined
    ? parseNumericArg("max-in-flight", args.values["max-in-flight"], 1)
    : undefined;

interface Conversation {
  identity: string;
  sessionId: string;
  questions: string[];
  next: number;
  lastServed: number;
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

const PARAPHRASES: Array<(q: string) => string> = [
  (q) => q,
  (q) => lowerFirst(q),
  (q) => `Hi! ${lowerFirst(q)}`,
  (q) => `Hey, quick one — ${lowerFirst(q)}`,
  (q) => `Can you tell me: ${lowerFirst(q)}`,
  (q) => `${q} Thanks!`,
];

function buildConversations(faq: FaqEntry[], targetQuestions: number): Conversation[] {
  const rng = mulberry32(SEED);
  const userPool = shuffled(
    rng,
    Array.from({ length: USERS }, (_, i) => `user_${i + 1}`),
  );
  const conversations: Conversation[] = [];
  let questions = 0;
  let userIdx = 0;
  let convIdx = 0;
  while (questions < targetQuestions) {
    const qCount = int(rng, 1, 3);
    const convQuestions: string[] = [];
    const usedEntries = new Set<number>();
    for (let i = 0; i < qCount; i++) {
      // Distinct FAQ entries per conversation so retrieval doesn't just repeat.
      let entryIdx = int(rng, 0, faq.length - 1);
      while (usedEntries.has(entryIdx)) entryIdx = (entryIdx + 1) % faq.length;
      usedEntries.add(entryIdx);
      const entry = faq[entryIdx] as FaqEntry;
      convQuestions.push(pick(rng, PARAPHRASES)(entry.question));
    }
    conversations.push({
      identity: userPool[userIdx % userPool.length] as string,
      sessionId: `conv_${convIdx}`,
      questions: convQuestions,
      next: 0,
      lastServed: 0,
    });
    questions += qCount;
    userIdx += 1;
    convIdx += 1;
  }
  return conversations;
}

function printSummary(elapsedS: number, statsByVariant: Map<string, VariantStats>): void {
  const clock = `${String(Math.floor(elapsedS / 60)).padStart(2, "0")}:${String(
    Math.floor(elapsedS % 60),
  ).padStart(2, "0")}`;
  console.log(`\n[${clock}] variant      runs  score   p95 lat   mean cost    errors`);
  for (const [variant, stats] of [...statsByVariant.entries()].sort()) {
    const s = stats.summary();
    console.log(
      `         ${variant.padEnd(11)} ${String(s.runs).padStart(4)}  ${(s.meanScore === null
        ? "-"
        : s.meanScore.toFixed(2)
      ).padStart(6)}  ${(s.p95LatencyMs === null ? "-" : `${Math.round(s.p95LatencyMs)} ms`).padStart(
        8,
      )}  ${fmtMoney(s.meanCostUsd).padStart(11)}  ${(s.errorRate * 100).toFixed(1)}%`,
    );
  }
}

async function main(): Promise<void> {
  const faq = await loadFaq();
  const targetQuestions = Math.max(1, Math.round(RPS * MINUTES * 60));
  const conversations = buildConversations(faq, targetQuestions);

  const reins = createReinsFromEnv({
    offline: OFFLINE,
    ...(FORCE_VARIANT ? { forceVariant: FORCE_VARIANT } : {}),
  });
  const llm = createLlm({ seed: SEED, degradeRate: DEGRADE, sleepScale: SLEEP_SCALE });
  const bot = createBot({ reins, llm, judge: createJudge(), faq, configKey: CONFIG_KEY });

  console.log(
    `\n${PRODUCT} support-bot simulator — ${conversations.length} conversations, ` +
      `${targetQuestions} questions at ${RPS}/s on ${CONFIG_KEY}, seed ${SEED}, mock degrade rate ${DEGRADE}`,
  );
  if (FORCE_VARIANT) {
    console.log(
      `DEMO AID: --force-variant ${FORCE_VARIANT} — serving that variant statically, bypassing Flagsmith.\n`,
    );
  } else if (OFFLINE || !env.flagsmithServerKey) {
    console.log(
      "Offline mode — nothing touches the network; every run uses code defaults (control).\n" +
        "Drop --offline and set FLAGSMITH_ENV_DEV_SERVER_KEY to evaluate the real flag.\n",
    );
  } else {
    console.log(`Evaluating flag ai_${CONFIG_KEY} on ${env.flagsmithApiUrl || "Flagsmith Cloud"}\n`);
  }

  const statsByVariant = new Map<string, VariantStats>();
  const startedAt = Date.now();
  const durationMs = MINUTES * 60_000;
  const tickMs = 1000 / RPS;
  const maxInFlight = MAX_IN_FLIGHT_OVERRIDE ?? Math.max(1, Math.ceil(RPS / 2));

  let queue = [...conversations];
  const active: Conversation[] = [];
  let inFlight = 0;
  let stopping = false;
  let done = 0;
  let errors = 0;

  const onResult = (result: AnswerResult): void => {
    const stats = statsByVariant.get(result.cfg.variant) ?? new VariantStats();
    stats.add({
      score: result.score,
      latencyMs: result.latencyMs,
      ...(result.costUsd !== undefined ? { costUsd: result.costUsd } : {}),
      error: result.error,
    });
    statsByVariant.set(result.cfg.variant, stats);
    if (result.error) errors += 1;
    // Correlate user feedback with quality: happy when the answer is right.
    if (result.score !== null) {
      void reins.feedback(result.cfg, "thumbs_up", result.score >= 0.8 ? 1 : 0);
    }
  };

  const serveNext = (conv: Conversation): void => {
    const question = conv.questions[conv.next] as string;
    conv.next += 1;
    conv.lastServed = Date.now();
    inFlight += 1;
    void bot
      .answer({ question, identity: conv.identity, sessionId: conv.sessionId })
      .then(onResult)
      .catch((err: unknown) => {
        errors += 1;
        console.error(`run failed: ${err instanceof Error ? err.message : String(err)}`);
      })
      .finally(() => {
        inFlight -= 1;
        done += 1;
      });
    if (conv.next >= conv.questions.length) {
      active.splice(active.indexOf(conv), 1);
    }
  };

  const ticker = setInterval(() => {
    if (stopping) return;
    if (inFlight >= maxInFlight) return;
    const elapsed = Date.now() - startedAt;
    if (queue.length === 0 && active.length === 0) return;
    if (elapsed >= durationMs && queue.length > 0) {
      // Time is up: stop admitting new conversations, let active ones finish.
      queue = [];
    }
    // Advance the least-recently-served active conversation, or admit a new one.
    let conv = active.length > 0 ? active.reduce((a, b) => (a.lastServed <= b.lastServed ? a : b)) : undefined;
    if ((conv === undefined || active.length < 2) && queue.length > 0) {
      conv = queue.shift() as Conversation;
      active.push(conv);
    }
    if (conv) serveNext(conv);
  }, tickMs);

  const summaryTimer = setInterval(() => {
    printSummary((Date.now() - startedAt) / 1000, statsByVariant);
  }, SUMMARY_INTERVAL_S * 1000);

  let finishing = false;
  const finish = async (): Promise<void> => {
    if (finishing) return; // signals and natural completion can race
    finishing = true;
    stopping = true;
    clearInterval(ticker);
    clearInterval(summaryTimer);
    // Drain in-flight runs (bounded).
    const drainDeadline = Date.now() + 15_000;
    while (inFlight > 0 && Date.now() < drainDeadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await reins.flush();
    await reins.close();
    console.log(
      `\nDone: ${done} answers, ${errors} errors, ${((Date.now() - startedAt) / 1000).toFixed(0)}s wall clock.`,
    );
    printSummary((Date.now() - startedAt) / 1000, statsByVariant);
  };

  const requestStop = (): void => {
    void finish().then(() => process.exit(0));
  };
  process.on("SIGINT", requestStop);
  process.on("SIGTERM", requestStop);
  process.on("SIGBREAK", requestStop);

  // Natural completion: queue drained, no active conversations, nothing in flight.
  while (queue.length > 0 || active.length > 0 || inFlight > 0) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    if (stopping) return;
  }
  await finish();
}

await main();
