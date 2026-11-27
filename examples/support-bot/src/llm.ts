/**
 * LLM client factory. Two implementations:
 *  - mock (src/mock-llm.ts): deterministic, zero keys, default.
 *  - live: any OpenAI-compatible chat-completions endpoint via fetch (no vendor SDK).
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

class LiveLlmClient implements LlmClient {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly timeoutMs: number,
  ) {}

  async chat(req: LlmRequest): Promise<LlmResponse> {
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
