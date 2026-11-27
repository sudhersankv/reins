import { afterEach, describe, expect, it } from "vitest";
import {
  createReins,
  gitPrompts,
  NullEventSink,
  type FlagSource,
  type Logger,
  type Reins,
  type RunRecord,
} from "reins";
import { createBot } from "../src/bot.js";
import { createJudge, keyFactCoverage, type Judge } from "../src/judge.js";
import { loadFaq } from "../src/kb.js";
import { paths } from "../src/env.js";
import { createMockLlm } from "../src/mock-llm.js";
import type { LlmClient } from "../src/llm-core.js";

const silentLogger: Logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

const DEFAULTS = {
  support_bot: {
    model: "acme/cloud-large",
    prompt: "support_bot@1",
    params: { temperature: 0.2, max_tokens: 500 },
  },
};

const CANDIDATE_VALUE = {
  reins: 1,
  variant: "candidate",
  model: "acme/cloud-small",
  prompt: "support_bot@2",
  params: { temperature: 0.5, max_tokens: 120 },
};

let open: Reins[] = [];
afterEach(async () => {
  for (const reins of open) await reins.close();
  open = [];
});

function track(reins: Reins): Reins {
  open.push(reins);
  return reins;
}

describe("bot", () => {
  it("falls back to code defaults when Flagsmith is unreachable", async () => {
    // Port 9 (discard) is closed: evaluation fails fast, the SDK must fall back, never throw.
    const reins = track(
      createReins({
        flagsmith: { environmentKey: "test-key", apiUrl: "http://127.0.0.1:9/api/v1/" },
        prompts: gitPrompts({ dir: paths.prompts }),
        defaults: DEFAULTS,
        logger: silentLogger,
        flushIntervalMs: 50,
        maxRetries: 1,
      }),
    );
    const bot = createBot({
      reins,
      llm: createMockLlm({ seed: 42, sleepScale: 0 }),
      judge: createJudge(),
      faq: await loadFaq(),
    });

    const result = await bot.answer({ question: "What uptime SLA does Acme Cloud offer?", identity: "user_1" });

    expect(result.error).toBe(false);
    expect(result.cfg.source).toBe("default");
    expect(result.cfg.variant).toBe("control");
    expect(result.cfg.model).toBe("acme/cloud-large");
    expect(result.cfg.prompt.ref).toBe("support_bot@1");
    // Grounded by the control prompt, the mock answers with every key fact.
    expect(result.score).toBe(1);
  });

  it("serves the candidate variant when the flag says so (and quality drops)", async () => {
    const candidateFlagSource: FlagSource = {
      async evaluate() {
        return {
          enabled: true,
          value: JSON.stringify(CANDIDATE_VALUE),
          inExperiment: false,
          variantKey: "candidate",
        };
      },
      recordExposure() {},
    };
    const reins = track(
      createReins({
        flagSource: candidateFlagSource,
        eventSink: new NullEventSink(),
        prompts: gitPrompts({ dir: paths.prompts }),
        defaults: DEFAULTS,
        logger: silentLogger,
      }),
    );
    const bot = createBot({
      reins,
      llm: createMockLlm({ seed: 42, sleepScale: 0 }),
      judge: createJudge(),
      faq: await loadFaq(),
    });

    const result = await bot.answer({ question: "What does the Free tier include?", identity: "user_2" });

    expect(result.error).toBe(false);
    expect(result.cfg.source).toBe("flagsmith");
    expect(result.cfg.variant).toBe("candidate");
    expect(result.cfg.model).toBe("acme/cloud-small");
    expect(result.cfg.prompt.ref).toBe("support_bot@2");
    // The lean prompt drops the KB context → the answer loses key facts.
    expect(result.score).not.toBeNull();
    expect(result.score as number).toBeLessThan(1);
  });

  it("measures latency around the LLM call only — the judge never pollutes it (and the run still gets the score)", async () => {
    const offline: FlagSource = {
      async evaluate() {
        return { enabled: false, value: null, inExperiment: false };
      },
      recordExposure() {},
    };
    const captured: RunRecord[] = [];
    const captureFetch: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { runs: RunRecord[] };
      captured.push(...body.runs);
      return new Response("{}", { status: 200 });
    };
    const reins = track(
      createReins({
        flagSource: offline,
        eventSink: new NullEventSink(),
        prompts: gitPrompts({ dir: paths.prompts }),
        defaults: DEFAULTS,
        logger: silentLogger,
        collector: { url: "http://collector.test", fetch: captureFetch },
        flushIntervalMs: 20,
        maxRetries: 1,
      }),
    );
    const JUDGE_DELAY_MS = 120;
    const slowJudge: Judge = async (input) => {
      await new Promise((resolve) => setTimeout(resolve, JUDGE_DELAY_MS));
      return keyFactCoverage(input.answer, input.keyFacts);
    };
    const bot = createBot({
      reins,
      llm: createMockLlm({ seed: 42, sleepScale: 0 }),
      judge: slowJudge,
      faq: await loadFaq(),
    });

    const result = await bot.answer({ question: "How do backups work?", identity: "user_latency" });

    expect(result.error).toBe(false);
    // LLM-only latency: the 120 ms judge must not show up in the caller-visible latency.
    expect(result.latencyMs).toBeLessThan(JUDGE_DELAY_MS);
    expect(result.score).toBe(1);
    await reins.flush();
    // …and the score still lands on the run record itself.
    expect(captured).toHaveLength(1);
    expect(captured[0]?.score).toBe(1);
    expect(captured[0]?.variant).toBe("control");
    expect(captured[0]?.error).toBe(false);
  });

  it("reports an error run (without throwing) when the LLM call itself fails", async () => {
    const offline: FlagSource = {
      async evaluate() {
        return { enabled: false, value: null, inExperiment: false };
      },
      recordExposure() {},
    };
    const reins = track(
      createReins({
        flagSource: offline,
        eventSink: new NullEventSink(),
        prompts: gitPrompts({ dir: paths.prompts }),
        defaults: DEFAULTS,
        logger: silentLogger,
      }),
    );
    const brokenLlm: LlmClient = {
      chat: () => Promise.reject(new Error("boom: provider timeout")),
    };
    const bot = createBot({ reins, llm: brokenLlm, judge: createJudge(), faq: await loadFaq() });

    const result = await bot.answer({ question: "How do backups work?", identity: "user_3" });
    expect(result.error).toBe(true);
    expect(result.errorMessage).toContain("boom");
    expect(result.answer).toBe("");
    expect(result.score).toBeNull();
  });
});
