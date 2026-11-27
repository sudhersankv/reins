/**
 * Interactive chat with the support bot — the "kick the tyres" half of the demo.
 * Each answer prints a dim footer with the variant, model, score, cost and latency,
 * so you can watch the flag decide which AI config serves you.
 */
import { createInterface } from "node:readline/promises";
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { env, PRODUCT } from "./env.js";
import { createBot } from "./bot.js";
import { createJudge } from "./judge.js";
import { createLlm } from "./llm.js";
import { createReinsFromEnv } from "./reins-client.js";
import { parseForceVariant } from "./cli.js";
import { fmtMoney } from "./stats.js";

const DIM = "\x1b[2m";
const RESET = "\x1b[0m";
const BOLD = "\x1b[1m";

const args = parseArgs({
  options: {
    offline: { type: "boolean", default: false },
    "force-variant": { type: "string" },
  },
  strict: true,
});
const offline = args.values.offline || process.env.REINS_OFFLINE === "1";
const forceVariant = parseForceVariant(args.values["force-variant"]);

async function main(): Promise<void> {
  const reins = createReinsFromEnv({ offline, ...(forceVariant ? { forceVariant } : {}) });
  const bot = createBot({ reins, llm: createLlm(), judge: createJudge() });

  const identity = `chat_${randomUUID().slice(0, 8)}`;
  const sessionId = `chat_session_${randomUUID().slice(0, 8)}`;

  console.log(`${BOLD}${PRODUCT} support bot${RESET} — ask anything about the product.`);
  const mode = forceVariant
    ? `DEMO AID variant=${forceVariant} (bypasses Flagsmith)`
    : `flagsmith=${offline ? "offline" : env.flagsmithServerKey ? "connected" : "offline (code defaults)"}`;
  console.log(
    `${DIM}identity=${identity} session=${sessionId} llm=${env.llmMode} ${mode} — /exit to quit${RESET}\n`,
  );

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  let stdinClosed = false;
  rl.on("close", () => {
    stdinClosed = true;
  });
  try {
    for (;;) {
      if (stdinClosed) break;
      let line: string;
      try {
        line = (await rl.question(`${BOLD}you>${RESET} `)).trim();
      } catch {
        break; // stdin closed mid-question (piped input ended)
      }
      if (line === "") continue;
      if (line === "/exit" || line === "/quit") break;

      const result = await bot.answer({ question: line, identity, sessionId });
      if (result.error) {
        console.log(`bot>  (the model call failed: ${result.errorMessage ?? "unknown error"})`);
      } else {
        console.log(`bot>  ${result.answer}`);
      }
      const score = result.score === null ? "-" : result.score.toFixed(2);
      console.log(
        `${DIM}      variant=${result.cfg.variant} model=${result.cfg.model} ` +
          `prompt=${result.cfg.prompt.ref} source=${result.cfg.source} score=${score} ` +
          `cost=${fmtMoney(result.costUsd ?? null)} latency=${result.latencyMs}ms${RESET}\n`,
      );
    }
  } finally {
    rl.close();
    await reins.flush();
    await reins.close();
  }
}

await main();
