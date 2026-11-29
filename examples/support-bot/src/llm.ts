/**
 * LLM client factory. Two implementations:
 *  - mock (src/mock-llm.ts): deterministic, zero keys, default.
 *  - live: any OpenAI-compatible chat-completions endpoint via fetch (no vendor SDK).
 *
 * Live mode is built for a rate-limited gateway: every call retries 429/502/503 and
 * network resets with exponential backoff + jitter (honouring Retry-After), and a
 * process-wide semaphore caps concurrency at 2 in-flight requests (answers AND judge
 * calls share it). Retries and gateway wait time never surface as separate runs —
 * only the final success (or final failure) counts.
 */
import { env, requireLiveLlmEnv } from "./env.js";
import { createMockLlm, type MockLlmOptions } from "./mock-llm.js";
import {
  costUsdFor,
  estimateTokens,
  type LlmClient,
  type LlmRequest,
  type LlmResponse,
} from "./llm-core.js";

/** Process-wide cap on concurrent gateway requests (all live clients share it). */
const MAX_CONCURRENT = 2;
let inFlight = 0;
const waiters: Array<() => void> = [];

async function acquireSlot(): Promise<void> {
  if (inFlight < MAX_CONCURRENT) {
    inFlight += 1;
    return;
  }
  await new Promise<void>((resolve) => waiters.push(resolve));
  inFlight += 1;
}

function releaseSlot(): void {
  inFlight -= 1;
  const next = waiters.shift();
  if (next) next();
}

/** Retry telemetry, read by the live runs' reports. */
export const liveLlmStats = {
  attempts: 0,
  retries: 0,
  retryAfterHits: 0,
  exhausted: 0,
};

const RETRYABLE_STATUSES = new Set([429, 502, 503]);
const MAX_ATTEMPTS = 7; // ~1-2 min of worst-case backoff, then a real error run

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Retry-After header in seconds (or an HTTP date); undefined when absent/unparseable. */
function retryAfterMs(res: Response): number | undefined {
  const raw = res.headers.get("retry-after");
  if (!raw) return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(raw);
  if (!Number.isNaN(date)) return Math.max(0, date - Date.now());
  return undefined;
}

export class LiveLlmClient implements LlmClient {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly timeoutMs: number,
  ) {}

  async chat(req: LlmRequest): Promise<LlmResponse> {
    let lastError: Error | undefined;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      if (attempt > 1) liveLlmStats.retries += 1;
      liveLlmStats.attempts += 1;
      try {
        return await this.chatOnce(req);
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        const retryable =
          (lastError as { retryable?: boolean }).retryable === true ||
          /ECONNRESET|ETIMEDOUT|fetch failed|aborted/i.test(lastError.message);
        if (!retryable || attempt === MAX_ATTEMPTS) break;
        const retryAfter = (lastError as { retryAfterMs?: number }).retryAfterMs;
        if (retryAfter !== undefined) liveLlmStats.retryAfterHits += 1;
        // Exponential backoff with jitter, capped; Retry-After wins when present.
        const backoff = Math.min(30_000, 1_000 * 2 ** (attempt - 1));
        const jittered = retryAfter ?? backoff * (0.5 + Math.random());
        await sleep(jittered);
      }
    }
    liveLlmStats.exhausted += 1;
    throw lastError ?? new Error("LLM request failed");
  }

  private async chatOnce(req: LlmRequest): Promise<LlmResponse> {
    await acquireSlot();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await fetch(`${this.baseUrl.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: req.model,
          messages: req.messages,
          temperature: req.temperature,
          max_tokens: req.maxTokens,
        }),
        signal: controller.signal,
      });
      if (RETRYABLE_STATUSES.has(res.status)) {
        const err = new Error(`LLM gateway ${res.status}`) as Error & {
          retryable?: boolean;
          retryAfterMs?: number;
        };
        err.retryable = true;
        err.retryAfterMs = retryAfterMs(res);
        throw err;
      }
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`LLM request failed: HTTP ${res.status} ${body.slice(0, 200)}`);
      }
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const text = data.choices?.[0]?.message?.content ?? "";
      const inputTokens =
        data.usage?.prompt_tokens ?? estimateTokens(req.messages.map((m) => m.content).join("\n"));
      const outputTokens = data.usage?.completion_tokens ?? estimateTokens(text);
      const costUsd = costUsdFor(req.model, inputTokens, outputTokens);
      return {
        text,
        model: req.model,
        inputTokens,
        outputTokens,
        ...(costUsd !== undefined ? { costUsd } : {}),
      };
    } finally {
      clearTimeout(timer);
      releaseSlot();
    }
  }
}

export function createLlm(mockOpts: MockLlmOptions = {}): LlmClient {
  if (env.llmMode === "live") {
    const { baseUrl, apiKey } = requireLiveLlmEnv();
    return new LiveLlmClient(baseUrl, apiKey, env.llmTimeoutMs);
  }
  return createMockLlm(mockOpts);
}
