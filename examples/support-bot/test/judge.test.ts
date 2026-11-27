import { describe, expect, it } from "vitest";
import { createJudge, keyFactCoverage, parseJudgeResponse } from "../src/judge.js";
import type { LlmClient } from "../src/llm-core.js";

describe("keyFactCoverage (mock judge)", () => {
  const facts = ["99.95% monthly uptime SLA", "10% service credit", "25% below 99.5%"];

  it("scores 1 when every key fact is present", () => {
    const answer = "We offer a 99.95% monthly uptime SLA, with a 10% service credit and 25% below 99.5%.";
    expect(keyFactCoverage(answer, facts)).toBe(1);
  });

  it("scores the fraction of facts present", () => {
    expect(keyFactCoverage("The SLA is 99.95% monthly uptime SLA.", facts)).toBeCloseTo(1 / 3);
  });

  it("scores 0 for empty answers and for garbled facts", () => {
    expect(keyFactCoverage("", facts)).toBe(0);
    expect(keyFactCoverage("The SLA is 00.06% monthly uptime SLA.", facts)).toBe(0);
  });

  it("is case and whitespace insensitive", () => {
    expect(keyFactCoverage("99.95%  MONTHLY\nuptime sla indeed", [facts[0] as string])).toBe(1);
  });

  it("scores 1 for a non-empty answer when there are no key facts", () => {
    expect(keyFactCoverage("Anything helpful.", [])).toBe(1);
  });
});

describe("parseJudgeResponse (live judge parsing)", () => {
  it("parses strict JSON", () => {
    expect(parseJudgeResponse('{"score": 0.4, "reason": "missing facts"}')).toEqual({
      score: 0.4,
      reason: "missing facts",
    });
  });

  it("extracts JSON embedded in prose", () => {
    const parsed = parseJudgeResponse('Assessment: {"score": 0.75, "reason": "ok"} — done.');
    expect(parsed?.score).toBe(0.75);
  });

  it("returns null on garbage, bad types and out-of-range scores", () => {
    expect(parseJudgeResponse("not json at all")).toBeNull();
    expect(parseJudgeResponse('{"score": "0.5", "reason": "string score"}')).toBeNull();
    expect(parseJudgeResponse('{"score": 1.5, "reason": "too high"}')).toBeNull();
    expect(parseJudgeResponse('{"score": -0.1}')).toBeNull();
    expect(parseJudgeResponse('{"reason": "no score"}')).toBeNull();
  });
});

describe("live judge (LLM_MODE=live)", () => {
  const input = { question: "q", answer: "a", reference: "r", keyFacts: ["f1"] };
  const silent = { warn: () => {}, error: () => {} };

  function okLlm(seen?: string[]): LlmClient {
    return {
      chat: async (req) => {
        seen?.push(req.model);
        return {
          text: '{"score": 0.5, "reason": "ok"}',
          model: req.model,
          inputTokens: 10,
          outputTokens: 5,
        };
      },
    };
  }

  it("falls back to the AI config's model when JUDGE_MODEL is unset", async () => {
    const seen: string[] = [];
    const judge = createJudge({ mode: "live", llm: okLlm(seen), logger: silent });
    expect(await judge({ ...input, model: "provider/control-model" })).toBe(0.5);
    expect(seen[0]).toBe("provider/control-model");
  });

  it("returns null and logs ONE clear error after repeated failures (never a silent null stream)", async () => {
    const errors: string[] = [];
    const failing: LlmClient = {
      chat: async () => {
        throw new Error("provider down");
      },
    };
    const judge = createJudge({
      mode: "live",
      llm: failing,
      logger: { warn: () => {}, error: (m) => errors.push(m) },
      failureThreshold: 3,
    });
    for (let i = 0; i < 5; i++) {
      expect(await judge({ ...input, model: "m" })).toBeNull();
    }
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("consecutive failures");
  });

  it("logs one clear error and returns null when no judge model is resolvable", async () => {
    const saved = process.env.JUDGE_MODEL;
    delete process.env.JUDGE_MODEL;
    try {
      const errors: string[] = [];
      const shouldNotRun: LlmClient = {
        chat: async () => {
          throw new Error("must not be called");
        },
      };
      const judge = createJudge({
        mode: "live",
        llm: shouldNotRun,
        logger: { warn: () => {}, error: (m) => errors.push(m) },
      });
      // No input.model, no opts.model, no JUDGE_MODEL env.
      expect(await judge(input)).toBeNull();
      expect(await judge(input)).toBeNull();
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain("JUDGE_MODEL");
    } finally {
      if (saved !== undefined) process.env.JUDGE_MODEL = saved;
    }
  });

  it("an unparseable judge response scores null (and counts towards the failure streak)", async () => {
    const errors: string[] = [];
    const gibberish: LlmClient = {
      chat: async (req) => ({
        text: "I cannot score this.",
        model: req.model,
        inputTokens: 10,
        outputTokens: 5,
      }),
    };
    const judge = createJudge({
      mode: "live",
      llm: gibberish,
      logger: { warn: () => {}, error: (m) => errors.push(m) },
      failureThreshold: 2,
    });
    expect(await judge({ ...input, model: "m" })).toBeNull();
    expect(await judge({ ...input, model: "m" })).toBeNull();
    expect(errors).toHaveLength(1);
  });
});
