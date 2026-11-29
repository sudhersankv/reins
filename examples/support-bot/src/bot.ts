/**
 * The bot itself: retrieve KB context, resolve the AI config through Reins (flag or
 * code defaults), render the prompt, call the LLM, judge the answer, and report the
 * run (tokens, cost, latency, errors, quality score) back through the SDK.
 */
import type { AIConfig, Reins } from "reins";
import { PRODUCT } from "./env.js";
import { formatContext, loadFaq, retrieve, type FaqEntry } from "./kb.js";
import type { LlmClient } from "./llm-core.js";
import type { Judge } from "./judge.js";

export interface BotDeps {
  reins: Reins;
  llm: LlmClient;
  judge: Judge;
  faq?: FaqEntry[];
  /** AI config key (feature `ai_<key>`). Default "support_bot". */
  configKey?: string;
}

export interface AnswerInput {
  question: string;
  identity: string;
  sessionId?: string;
}

export interface AnswerResult {
  answer: string;
  cfg: AIConfig;
  /** Judge score 0..1, or null when the judge could not score (live parse failure). */
  score: number | null;
  inputTokens: number;
  outputTokens: number;
  costUsd?: number;
  latencyMs: number;
  error: boolean;
  errorMessage?: string;
}

export interface Bot {
  answer(input: AnswerInput): Promise<AnswerResult>;
}

export function createBot(deps: BotDeps): Bot {
  const faqPromise = deps.faq ? Promise.resolve(deps.faq) : loadFaq();
  const configKey = deps.configKey ?? "support_bot";

  return {
    async answer({ question, identity, sessionId }): Promise<AnswerResult> {
      const faq = await faqPromise;

      const cfg = await deps.reins.get(configKey, {
        identity,
        ...(sessionId !== undefined ? { sessionId } : {}),
      });

      // The AI config's params can tune retrieval: context_k shrinks the KB window
      // (the concise variant's cost lever). Default 3.
      const params = cfg.params as { temperature?: number; max_tokens?: number; context_k?: number };
      const contextK =
        typeof params.context_k === "number" && params.context_k >= 1
          ? Math.floor(params.context_k)
          : 3;
      const hits = retrieve(question, faq, contextK);
      const context = formatContext(hits);
      const reference = hits[0]?.entry.answer ?? "";
      const keyFacts = hits[0]?.entry.keyFacts ?? [];

      const run = cfg.startRun();
      const started = performance.now();

      let prompt: string;
      try {
        prompt = cfg.prompt.render({ product: PRODUCT, context, question });
      } catch (err) {
        await run.end({ error: true });
        throw err; // programmer error: a template variable we didn't pass
      }

      try {
        // Latency is measured around the LLM call ONLY: the judge (which is a second LLM
        // call in live mode) must not pollute the p95 guardrail signal.
        const llmStart = performance.now();
        const res = await deps.llm.chat({
          model: cfg.model,
          messages: [{ role: "user", content: prompt }],
          ...(params.temperature !== undefined ? { temperature: params.temperature } : {}),
          ...(params.max_tokens !== undefined ? { maxTokens: params.max_tokens } : {}),
        });
        const llmLatencyMs = Math.round(performance.now() - llmStart);

        const score = await deps.judge({
          question,
          answer: res.text,
          reference,
          keyFacts,
          model: cfg.model,
        });

        // Pass the LLM-only latency so judge time never counts towards the latency guardrail.
        await run.end({
          inputTokens: res.inputTokens,
          outputTokens: res.outputTokens,
          ...(res.costUsd !== undefined ? { costUsd: res.costUsd } : {}),
          error: false,
          ...(score !== null ? { score } : {}),
          latencyMs: llmLatencyMs,
        });
        return {
          answer: res.text,
          cfg,
          score,
          inputTokens: res.inputTokens,
          outputTokens: res.outputTokens,
          ...(res.costUsd !== undefined ? { costUsd: res.costUsd } : {}),
          latencyMs: llmLatencyMs,
          error: false,
        };
      } catch (err) {
        // The LLM itself failed (timeout, 5xx, ...). Report the error run, return empty.
        await run.end({ error: true });
        return {
          answer: "",
          cfg,
          score: null,
          inputTokens: 0,
          outputTokens: 0,
          latencyMs: Math.round(performance.now() - started),
          error: true,
          errorMessage: err instanceof Error ? err.message : String(err),
        };
      }
    },
  };
}
