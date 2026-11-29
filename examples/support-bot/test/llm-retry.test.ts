import { afterEach, describe, expect, it, vi } from "vitest";
import { LiveLlmClient, liveLlmStats } from "../src/llm.js";
import type { LlmRequest } from "../src/llm-core.js";

const REQ: LlmRequest = { model: "test/model", messages: [{ role: "user", content: "hi" }] };

function jsonResponse(status: number, body: unknown, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

const OK_BODY = {
  choices: [{ message: { content: "hello back" } }],
  usage: { prompt_tokens: 10, completion_tokens: 5 },
};

describe("LiveLlmClient retries (rate-limited gateway)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("retries 429 with Retry-After and succeeds without surfacing the attempts", async () => {
    const calls: number[] = [];
    vi.stubGlobal("fetch", async () => {
      calls.push(Date.now());
      if (calls.length <= 2) {
        return jsonResponse(429, { error: "slow down" }, { "retry-after": "0" });
      }
      return jsonResponse(200, OK_BODY);
    });
    const client = new LiveLlmClient("https://gw.test", "key", 5_000);
    const res = await client.chat(REQ);
    expect(res.text).toBe("hello back");
    expect(calls).toHaveLength(3);
    expect(liveLlmStats.retryAfterHits).toBeGreaterThanOrEqual(2);
  });

  it("does not retry a non-retryable 400", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls += 1;
      return jsonResponse(400, { error: "bad request" });
    });
    const client = new LiveLlmClient("https://gw.test", "key", 5_000);
    await expect(client.chat(REQ)).rejects.toThrow("HTTP 400");
    expect(calls).toBe(1);
  });

  it("exhausts retries on a persistently failing gateway and throws one error", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls += 1;
      return jsonResponse(503, { error: "down" }, { "retry-after": "0" });
    });
    const client = new LiveLlmClient("https://gw.test", "key", 5_000);
    await expect(client.chat(REQ)).rejects.toThrow("503");
    expect(calls).toBe(7); // MAX_ATTEMPTS
  });
});
