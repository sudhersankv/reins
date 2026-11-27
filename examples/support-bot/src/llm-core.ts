/**
 * Shared LLM types, token estimation and the fictional provider's price table.
 * Kept dependency-free so llm.ts and mock-llm.ts can both import it without cycles.
 */

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LlmRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
}

export interface LlmResponse {
  text: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  /** USD cost when the model is in the price table (always in mock mode). */
  costUsd?: number;
  /** Mock-only internals, handy in tests and demos. Absent in live mode. */
  debug?: { mode: "grounded" | "memory"; degraded: boolean };
}

export interface LlmClient {
  chat(req: LlmRequest): Promise<LlmResponse>;
}

/** Rough tokenizer: 1 token ≈ 4 characters, standard for English prose. */
export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

/** USD per token, keyed by model id. Matches the fictional provider's price sheet. */
export const MODEL_PRICES: Record<string, { input: number; output: number }> = {
  "acme/cloud-large": { input: 2.0 / 1_000_000, output: 8.0 / 1_000_000 },
  "acme/cloud-small": { input: 0.1 / 1_000_000, output: 0.4 / 1_000_000 },
};

let envPrices: Record<string, { input: number; output: number }> | null = null;

/** MODEL_PRICES merged with the LLM_PRICES env override: `{ "<model>": [inPerMTok, outPerMTok] }`. */
function priceTable(): Record<string, { input: number; output: number }> {
  if (envPrices === null) {
    envPrices = {};
    const raw = process.env.LLM_PRICES;
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        for (const [model, pair] of Object.entries(parsed)) {
          if (Array.isArray(pair) && pair.length === 2 && pair.every((n) => typeof n === "number")) {
            const [inPerMTok, outPerMTok] = pair as [number, number];
            envPrices[model] = { input: inPerMTok / 1_000_000, output: outPerMTok / 1_000_000 };
          }
        }
      } catch {
        console.warn("support-bot: LLM_PRICES is not valid JSON — ignored");
      }
    }
  }
  return { ...MODEL_PRICES, ...envPrices };
}

const warnedUnpriced = new Set<string>();

export function costUsdFor(
  model: string,
  inputTokens: number,
  outputTokens: number,
): number | undefined {
  const price = priceTable()[model];
  if (!price) {
    if (!warnedUnpriced.has(model)) {
      warnedUnpriced.add(model);
      console.warn(
        `support-bot: no price for model "${model}" — cost metrics skipped for it. ` +
          `Add LLM_PRICES={"${model}":[<inPerMTok>,<outPerMTok>]} to fix.`,
      );
    }
    return undefined;
  }
  return inputTokens * price.input + outputTokens * price.output;
}
