import { describe, expect, it } from "vitest";
import {
  chainPrompts,
  gitPrompts,
  langfusePrompts,
  PromptNotFoundError,
  ReinsError,
} from "../src/index.js";
import { FIXTURE_PROMPTS, createLogger, recordingFetch } from "./helpers.js";

function textPrompt(overrides: Record<string, unknown> = {}) {
  return {
    type: "text",
    prompt: "You are helpful. Tone: {{tone}}.",
    name: "support_bot",
    version: 3,
    labels: ["production"],
    tags: [],
    config: {},
    ...overrides,
  };
}

function makeStore(
  handler: Parameters<typeof recordingFetch>[0],
  opts: { cacheTtlMs?: number; requestTimeoutMs?: number } = {},
) {
  const { calls, fetch } = recordingFetch(handler);
  const store = langfusePrompts({
    baseUrl: "https://lf.test",
    publicKey: "pk-lf",
    secretKey: "sk-lf",
    fetch,
    cacheTtlMs: opts.cacheTtlMs,
    requestTimeoutMs: opts.requestTimeoutMs,
  });
  return { store, calls };
}

describe("langfusePrompts", () => {
  it("fetches a text prompt by version with basic auth", async () => {
    const { store, calls } = makeStore(() => ({ status: 200, body: textPrompt() }));

    const prompt = await store.get("support_bot@3");

    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.url).toBe("https://lf.test/api/public/v2/prompts/support_bot?version=3");
    expect(call.headers["authorization"]).toBe(
      `Basic ${Buffer.from("pk-lf:sk-lf").toString("base64")}`,
    );
    expect(prompt.ref).toBe("support_bot@3");
    expect(prompt.text).toBe("You are helpful. Tone: {{tone}}.");
    expect(prompt.langfuse).toEqual({ name: "support_bot", version: 3 });
  });

  it("treats a non-numeric ref segment as a label", async () => {
    const { store, calls } = makeStore(() => ({ status: 200, body: textPrompt() }));

    await store.get("support_bot@production");

    expect(calls[0]!.url).toBe(
      "https://lf.test/api/public/v2/prompts/support_bot?label=production",
    );
  });

  it("URL-encodes folder names", async () => {
    const { store, calls } = makeStore(() => ({
      status: 200,
      body: textPrompt({ name: "folder/support_bot" }),
    }));

    await store.get("folder/support_bot@3");

    expect(calls[0]!.url).toContain("prompts/folder%2Fsupport_bot?version=3");
  });

  it("flattens chat prompts into role blocks, keeping {{vars}} and placeholders", async () => {
    const { store } = makeStore(() => ({
      status: 200,
      body: {
        type: "chat",
        prompt: [
          { role: "system", content: "Be {{tone}}." },
          { role: "user", content: "{{question}}" },
          { type: "placeholder", name: "history" },
        ],
        name: "support_bot",
        version: 4,
        labels: [],
        tags: [],
        config: {},
      },
    }));

    const prompt = await store.get("support_bot@4");

    expect(prompt.text).toBe("system:\nBe {{tone}}.\n\nuser:\n{{question}}\n\n[placeholder: history]");
    expect(prompt.langfuse).toEqual({ name: "support_bot", version: 4 });
  });

  it("caches prompts for cacheTtlMs and refetches after expiry", async () => {
    const { store, calls } = makeStore(() => ({ status: 200, body: textPrompt() }), {
      cacheTtlMs: 30,
    });

    const first = await store.get("support_bot@3");
    const second = await store.get("support_bot@3");
    expect(second).toBe(first);
    expect(calls).toHaveLength(1);

    await new Promise((resolve) => setTimeout(resolve, 50));
    await store.get("support_bot@3");
    expect(calls).toHaveLength(2);
  });

  it("throws PromptNotFoundError on 404", async () => {
    const { store } = makeStore(() => ({ status: 404, body: {} }));
    await expect(store.get("ghost@1")).rejects.toThrow(PromptNotFoundError);
  });

  it("throws on server errors (so chains and defaults can take over)", async () => {
    const { store } = makeStore(() => ({ status: 500, body: {} }));
    await expect(store.get("support_bot@3")).rejects.toThrow(/status 500/);
  });

  it("times out a hung Langfuse", async () => {
    const hanging = ((_input: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true },
        );
      })) as typeof fetch;
    const store = langfusePrompts({
      baseUrl: "https://lf.test",
      publicKey: "pk",
      secretKey: "sk",
      fetch: hanging,
      requestTimeoutMs: 30,
    });

    await expect(store.get("support_bot@3")).rejects.toThrow(/prompt fetch failed/);
  });

  it("rejects bad refs and missing keys as programmer errors", async () => {
    const { store } = makeStore(() => ({ status: 200, body: textPrompt() }));
    await expect(store.get("no-at")).rejects.toThrow(ReinsError);
    await expect(store.get("a@b@c")).rejects.toThrow(ReinsError);
    expect(() => langfusePrompts({ publicKey: "", secretKey: "sk" })).toThrow(ReinsError);
    expect(() => langfusePrompts({ publicKey: "pk", secretKey: "" })).toThrow(ReinsError);
  });
});

describe("chainPrompts", () => {
  it("falls back to the secondary store when the primary errors", async () => {
    const { store: primary, calls } = makeStore(() => ({ status: 500, body: {} }));
    const fallback = gitPrompts({ dir: FIXTURE_PROMPTS });
    const { logger, messages } = createLogger();
    const store = chainPrompts(primary, fallback, { logger });

    const prompt = await store.get("support_bot@1");

    expect(calls).toHaveLength(1); // Langfuse was tried first
    expect(prompt.text).toContain("helpful support bot"); // git served it
    expect(prompt.langfuse).toBeUndefined();
    expect(messages.warn.some((m) => m.includes("fallback store"))).toBe(true);
  });

  it("serves from the primary when healthy, without touching the fallback", async () => {
    const { store: primary, calls } = makeStore(() => ({ status: 200, body: textPrompt() }));
    let fallbackCalls = 0;
    const store = chainPrompts(primary, {
      get: () => {
        fallbackCalls++;
        return Promise.resolve({ ref: "x@1", text: "fallback" });
      },
    });

    const prompt = await store.get("support_bot@3");

    expect(prompt.text).toContain("You are helpful");
    expect(fallbackCalls).toBe(0);
    expect(calls).toHaveLength(1);
  });
});
