/**
 * The judge scores an answer 0..1 against the FAQ reference.
 *  - Mock mode (default): deterministic key-fact coverage — the fraction of the entry's
 *    key facts present (verbatim, case-insensitive) in the answer.
 *  - Live mode (LLM_MODE=live): LLM-as-judge with a short rubric, strict JSON out,
 *    parsed defensively. Any parse/validation failure returns null, and the caller
 *    must then NOT send a quality score (better no signal than a wrong one).
 *
 * Live-mode model resolution: explicit option → JUDGE_MODEL env → the model of the AI
 * config being judged (input.model). If none exists, or the judge fails repeatedly,
 * ONE clear error is logged — never a silent stream of null scores.
 */
import { env } from "./env.js";
import { createLlm } from "./llm.js";
import type { LlmClient } from "./llm-core.js";

export interface JudgeInput {
  question: string;
  answer: string;
  reference: string;
  keyFacts: string[];
  /** Model of the AI config that produced the answer; live-mode judge fallback. */
  model?: string;
}

export type Judge = (input: JudgeInput) => Promise<number | null>;

function normalize(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

/** Deterministic mock judge: fraction of key facts present in the answer. */
export function keyFactCoverage(answer: string, keyFacts: string[]): number {
  if (answer.trim().length === 0) return 0;
  if (keyFacts.length === 0) return 1;
  const haystack = normalize(answer);
  let present = 0;
  for (const fact of keyFacts) {
    if (haystack.includes(normalize(fact))) present += 1;
  }
  return present / keyFacts.length;
}

/** Extract a {score, reason} object from an LLM judge response. Null on any problem. */
export function parseJudgeResponse(text: string): { score: number; reason: string } | null {
  const match = /\{[^{}]*\}/s.exec(text);
  if (!match) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(match[0]);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const { score, reason } = parsed as { score?: unknown; reason?: unknown };
  if (typeof score !== "number" || Number.isNaN(score) || score < 0 || score > 1) return null;
  return { score, reason: typeof reason === "string" ? reason : "" };
}

const JUDGE_RUBRIC = `You are grading a customer support answer for Acme Cloud.
Score the ANSWER from 0 to 1 based only on whether it states the KEY FACTS correctly and completely.
Wrong numbers or missing facts lower the score. Style does not matter.
Respond with strict JSON only: {"score": <number 0..1>, "reason": "<one short sentence>"}.`;

function buildJudgePrompt(input: JudgeInput): string {
  return [
    `QUESTION: ${input.question}`,
    `REFERENCE: ${input.reference}`,
    `KEY FACTS: ${input.keyFacts.join("; ") || "(none)"}`,
    `ANSWER: ${input.answer}`,
  ].join("\n");
}

export interface JudgeLogger {
  warn(message: string): void;
  error(message: string): void;
}

/**
 * Live judge with the reason preserved (used by the live-examples capture).
 * Returns null on any failure — same defensive contract as createJudge.
 */
export async function judgeLiveDetailed(
  llm: LlmClient,
  model: string,
  input: JudgeInput,
): Promise<{ score: number; reason: string } | null> {
  try {
    const res = await llm.chat({
      model,
      temperature: 0,
      maxTokens: 150,
      messages: [
        { role: "system", content: JUDGE_RUBRIC },
        { role: "user", content: buildJudgePrompt(input) },
      ],
    });
    return parseJudgeResponse(res.text);
  } catch {
    return null;
  }
}

export interface JudgeOptions {
  /** Explicit live-mode judge model (highest priority). */
  model?: string;
  llm?: LlmClient;
  logger?: JudgeLogger;
  /** Test seam: force a mode instead of reading LLM_MODE. */
  mode?: "mock" | "live";
  /** Consecutive failures before the one-time error log. Default 3. */
  failureThreshold?: number;
}

export function createJudge(opts: JudgeOptions = {}): Judge {
  const mode = opts.mode ?? env.llmMode;
  if (mode !== "live") {
    return async (input) => keyFactCoverage(input.answer, input.keyFacts);
  }
  const llm = opts.llm ?? createLlm();
  const logger = opts.logger ?? console;
  const threshold = Math.max(1, opts.failureThreshold ?? 3);
  let consecutiveFailures = 0;
  let streakLogged = false;
  let configErrorLogged = false;

  return async (input) => {
    // Explicit judge model first (a DIFFERENT vendor than the answering model, so the
    // judge never grades itself); the AI config's model is only a last-resort fallback.
    const model = opts.model ?? process.env.JUDGE_MODEL ?? input.model;
    if (!model) {
      if (!configErrorLogged) {
        configErrorLogged = true;
        logger.error(
          "support-bot judge: no judge model — set JUDGE_MODEL (the AI config had no model to " +
            "fall back to). Quality scores are disabled (null).",
        );
      }
      return null;
    }
    try {
      const res = await llm.chat({
        model,
        temperature: 0,
        maxTokens: 150,
        messages: [
          { role: "system", content: JUDGE_RUBRIC },
          { role: "user", content: buildJudgePrompt(input) },
        ],
      });
      const parsed = parseJudgeResponse(res.text);
      if (!parsed) {
        throw new Error(`unparseable judge response: ${res.text.slice(0, 80)}`);
      }
      consecutiveFailures = 0;
      streakLogged = false;
      return parsed.score;
    } catch (err) {
      consecutiveFailures += 1;
      if (consecutiveFailures >= threshold && !streakLogged) {
        streakLogged = true;
        logger.error(
          `support-bot judge: ${consecutiveFailures} consecutive failures ` +
            `(${err instanceof Error ? err.message : String(err)}) — returning null scores. ` +
            `Check JUDGE_MODEL and the LLM_* settings.`,
        );
      }
      return null;
    }
  };
}
