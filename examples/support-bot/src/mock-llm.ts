/**
 * Deterministic, seedable mock LLM. It emulates a fictional provider ("acme") with two
 * models — a pricey large one and a cheap small one — and, crucially, emulates how a
 * real model behaves with each prompt version:
 *
 *  - Grounded (prompt includes the `## Knowledge base` context block, i.e. prompt v1):
 *    the mock "reads" the provided entries and answers with the reference facts intact.
 *  - Memory (no context block, i.e. prompt v2 "answer from memory"): the mock answers
 *    from built-in parametric knowledge. A configurable fraction of answers confidently
 *    state garbled facts (digit-shifted numbers); the rest are vague and unspecific.
 *    It NEVER throws and NEVER returns an error for v2 — the quality regression is
 *    invisible to error-rate monitoring, which is exactly the failure mode Reins guards.
 *
 * Determinism: all randomness derives from hash(seed, model, prompt), so the same request
 * always produces the same response regardless of call order or concurrency.
 */
import { env, paths } from "./env.js";
import { loadFaq, parseContext, retrieve, tokenize, type FaqEntry } from "./kb.js";
import { rngFor } from "./rng.js";
import { costUsdFor, estimateTokens, type LlmClient, type LlmRequest, type LlmResponse } from "./llm-core.js";

export interface MockLlmOptions {
  seed?: number;
  /** Fraction of memory-mode answers that get garbled facts. Default env MOCK_DEGRADE_RATE (0.45). */
  degradeRate?: number;
  /** Wall-clock multiplier for simulated latency. 1 = real time, 0 = instant. */
  sleepScale?: number;
  /** FAQ file used as "parametric knowledge". Defaults to data/faq.json. */
  faqFile?: string;
}

interface ModelProfile {
  baseLatencyMs: number;
  msPerOutputToken: number;
}

const MODEL_PROFILES: Record<string, ModelProfile> = {
  "acme/cloud-large": { baseLatencyMs: 800, msPerOutputToken: 25 },
  "acme/cloud-small": { baseLatencyMs: 220, msPerOutputToken: 8 },
};
const DEFAULT_PROFILE: ModelProfile = { baseLatencyMs: 500, msPerOutputToken: 15 };

const QUESTION_MARKER = "Customer question:";

/**
 * Plausible substitutions that make a wrong fact look like a genuine misremembering
 * (99.95% → 99.5%, 30 days → 7 days), not a mangled string.
 */
const NUMBER_SWAPS: Record<string, string> = {
  "99.95": "99.5",
  "99.5": "99.0",
  "99.0": "98.0",
  "100,000": "10,000",
  "100": "50",
  "600": "60",
  "90": "30",
  "60": "90",
  "45": "60",
  "30": "7",
  "24": "12",
  "15": "45",
  "13": "12",
  "12": "6",
  "10": "5",
  "7": "14",
  "6": "3",
  "5": "15",
  "4": "8",
  "3": "2",
  "2": "5",
  "2.4": "3.0",
  "1": "4",
  "64": "32",
  "32": "16",
  "16": "15",
  "0.05": "0.10",
  "180": "280",
  "200": "100",
};

const WORD_SWAPS: Array<[RegExp, string]> = [
  [/\bminutes\b/i, "hours"],
  [/\bhours\b/i, "days"],
  [/\bdays\b/i, "weeks"],
  [/\bweeks\b/i, "months"],
  [/\bmonthly\b/i, "yearly"],
  [/\bfree\b/i, "paid"],
  [/\bunlimited\b/i, "capped"],
];

const NUMBER_TOKEN = /\d[\d,]*(?:\.\d+)?/;

/** Return a confidently wrong but natural-looking version of a key fact. */
export function garbleFact(fact: string): string {
  const match = NUMBER_TOKEN.exec(fact);
  if (match) {
    const token = match[0];
    let wrong = NUMBER_SWAPS[token];
    if (wrong === undefined) {
      const dot = token.indexOf(".");
      if (dot !== -1 && token.length - dot - 1 >= 2) {
        // 2+ fraction digits: drop the last one (99.95 -> 99.9).
        wrong = token.slice(0, -1);
      } else {
        // Bump the last digit by one — never produces a leading zero.
        const last = token.charCodeAt(token.length - 1) - 48;
        wrong = `${token.slice(0, -1)}${(last + 1) % 10}`;
      }
    }
    return fact.slice(0, match.index) + wrong + fact.slice(match.index + token.length);
  }
  for (const [pattern, replacement] of WORD_SWAPS) {
    if (pattern.test(fact)) return fact.replace(pattern, replacement);
  }
  // Last resort: swap the first two words ("community forum" -> "forum community").
  const words = fact.split(" ");
  if (words.length >= 2) {
    const [a, b, ...rest] = words as [string, string, ...string[]];
    return [b, a, ...rest].join(" ");
  }
  return `${fact} (usually)`;
}

function extractQuestion(prompt: string): string {
  const idx = prompt.lastIndexOf(QUESTION_MARKER);
  if (idx === -1) return prompt.trim();
  return prompt.slice(idx + QUESTION_MARKER.length).trim();
}

function bestContextMatch(
  question: string,
  entries: Array<{ question: string; answer: string }>,
): { question: string; answer: string } | undefined {
  const qTokens = new Set(tokenize(question));
  let best: { question: string; answer: string } | undefined;
  let bestScore = -1;
  for (const entry of entries) {
    let score = 0;
    for (const tok of tokenize(entry.question)) {
      if (qTokens.has(tok)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      best = entry;
    }
  }
  return best;
}

function groundedAnswer(contextMatch: { answer: string }): string {
  return `${contextMatch.answer}\n\nDoes that help? I can go into more detail on any of these points.`;
}

/** Marker of prompt v3: grounded but concise. v1/v2 never contain the word. */
const CONCISE_PATTERN = /\bconcise/i;

function normalize(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+(?=[A-Z(])/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/**
 * The concise-grounded answer (prompt v3): keep only fact-bearing sentences, no closing
 * filler — every key fact survives verbatim (judge ≈ 1.0) with fewer output tokens.
 * ~8% of answers drop one fact, emulating the slight quality cost of real compression.
 */
function conciseAnswer(rng: () => number, entry: FaqEntry): string {
  const sentences = splitSentences(entry.answer);
  const factful = sentences.filter((s) =>
    entry.keyFacts.some((f) => normalize(s).includes(normalize(f))),
  );
  const kept = factful.length > 0 ? factful : sentences;
  let text = kept.join(" ");
  const missing = entry.keyFacts.filter((f) => !normalize(text).includes(normalize(f)));
  if (missing.length > 0) {
    text += ` Details: ${missing.join("; ")}.`;
  }
  if (rng() < 0.08 && entry.keyFacts.length > 1) {
    const dropped = entry.keyFacts[Math.floor(rng() * entry.keyFacts.length)] as string;
    text = text.replace(dropped, "the standard terms");
  }
  return text;
}

function vagueAnswer(rng: () => number, entry: FaqEntry): string {
  const openers = [
    "Yes, Acme Cloud covers that — I'd check the docs for the exact numbers.",
    "That's supported as far as I know, though I don't have the specifics in front of me.",
    "Good question — it depends on your plan, so the docs are the safest bet.",
  ];
  // Half the time a vague answer still mentions one true fact (the first one), which
  // keeps the quality degradation gradual rather than binary.
  if (rng() < 0.5) {
    const fact = entry.keyFacts[0];
    if (fact !== undefined) {
      return `Roughly speaking, ${fact.charAt(0).toLowerCase()}${fact.slice(1)} — beyond that I'd have to check the documentation.`;
    }
  }
  return openers[Math.floor(rng() * openers.length)] as string;
}

function garbledAnswer(rng: () => number, entry: FaqEntry): string {
  const count = entry.keyFacts.length >= 2 && rng() < 0.5 ? 2 : 1;
  const facts = [...entry.keyFacts].slice(0, count).map(garbleFact);
  const joined = facts.join(" and ");
  const closers = [
    "That should be all you need to know.",
    "Hope that helps!",
    "Pretty sure that's right.",
  ];
  const closer = closers[Math.floor(rng() * closers.length)] as string;
  return `Quick answer: it's ${joined}. ${closer}`;
}

export function createMockLlm(opts: MockLlmOptions = {}): LlmClient {
  const seed = opts.seed ?? env.mockSeed;
  const degradeRate = opts.degradeRate ?? env.mockDegradeRate;
  const sleepScale = opts.sleepScale ?? env.mockSleepScale;
  const faqFile = opts.faqFile ?? paths.faq;

  async function sleep(ms: number): Promise<void> {
    if (sleepScale <= 0 || ms <= 0) return;
    await new Promise((resolve) => setTimeout(resolve, ms * sleepScale));
  }

  return {
    async chat(req: LlmRequest): Promise<LlmResponse> {
      const prompt = req.messages.map((m) => m.content).join("\n");
      const rng = rngFor("mock-llm", seed, req.model, prompt);
      const question = extractQuestion(prompt);

      const contextEntries = parseContext(prompt);
      let text: string;
      let mode: "grounded" | "memory";
      let degraded = false;

      if (contextEntries.length > 0) {
        // Prompt v1/v3: grounding context present — the mock reads it and answers correctly.
        mode = "grounded";
        const match = bestContextMatch(question, contextEntries) ?? contextEntries[0];
        if (!match) {
          text = "I don't have that in our documentation.";
        } else if (CONCISE_PATTERN.test(prompt)) {
          // Prompt v3: grounded but concise — same facts, fewer output tokens.
          const faq = await loadFaq(faqFile);
          const entry = faq.find((e) => e.question === match.question);
          text = entry ? conciseAnswer(rng, entry) : groundedAnswer(match);
        } else {
          text = groundedAnswer(match);
        }
      } else {
        // Prompt v2: no context — the mock answers from "memory".
        mode = "memory";
        const faq = await loadFaq(faqFile);
        const hit = retrieve(question, faq, 1)[0];
        if (!hit || hit.score === 0) {
          text = "I'm not sure about that one — best to check the Acme Cloud docs.";
        } else if (rng() < degradeRate) {
          degraded = true;
          text = garbledAnswer(rng, hit.entry);
        } else {
          text = vagueAnswer(rng, hit.entry);
        }
      }

      const inputTokens = estimateTokens(prompt);
      const outputTokens = estimateTokens(text);
      const profile = MODEL_PROFILES[req.model] ?? DEFAULT_PROFILE;
      const jitter = 0.8 + rng() * 0.4; // ±20%
      const latencyMs = (profile.baseLatencyMs + profile.msPerOutputToken * outputTokens) * jitter;
      await sleep(latencyMs);

      const costUsd = costUsdFor(req.model, inputTokens, outputTokens);
      return {
        text,
        model: req.model,
        inputTokens,
        outputTokens,
        ...(costUsd !== undefined ? { costUsd } : {}),
        debug: { mode, degraded },
      };
    },
  };
}
