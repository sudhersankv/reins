import { describe, expect, it } from "vitest";
import { createReins, gitPrompts, ReinsError } from "../src/index.js";
import type { RunRecord } from "../src/wire.js";
import {
  DEFAULTS,
  FakeEventSink,
  FakeFlagSource,
  FIXTURE_PROMPTS,
  captureIntervals,
  createLogger,
  flagValue,
  recordingFetch,
} from "./helpers.js";

function enabledFlag() {
  return { enabled: true, value: flagValue(), inExperiment: false } as const;
}

describe("createReins", () => {
  it("requires at least one default", () => {
    expect(() =>
      createReins({ flagSource: new FakeFlagSource(), defaults: {} }),
    ).toThrow(ReinsError);
  });

  it("requires flagsmith.environmentKey when no flagSource is injected", () => {
    expect(() => createReins({ defaults: { ...DEFAULTS } })).toThrow(/environmentKey/);
  });

  it("wires langfuse tracing from config: runs produce OTLP spans and scores", async () => {
    const flagSource = new FakeFlagSource();
    flagSource.handler = () => enabledFlag();
    const lfFetch = recordingFetch(() => ({ status: 200, body: {} }));
    const reins = createReins({
      flagSource,
      defaults: { ...DEFAULTS },
      prompts: gitPrompts({ dir: FIXTURE_PROMPTS }),
      langfuse: { publicKey: "pk", secretKey: "sk", baseUrl: "https://lf.test", fetch: lfFetch.fetch },
      logger: createLogger().logger,
    });

    const cfg = await reins.get("support_bot", { identity: "u" });
    await cfg.startRun().end({ score: 0.5, input: "secret-in", output: "secret-out" });
    await reins.flush();

    const otel = lfFetch.calls.filter((c) => c.url === "https://lf.test/api/public/otel/v1/traces");
    const scores = lfFetch.calls.filter((c) => c.url === "https://lf.test/api/public/scores");
    expect(otel).toHaveLength(1);
    expect(scores).toHaveLength(1);
    // captureIO defaults to off: raw texts never leave the process.
    const body = JSON.stringify(otel[0]!.body);
    expect(body).not.toContain("secret-in");
    expect(body).not.toContain("secret-out");
    await reins.close();
  });

  it("forwards run IO to trace hooks only when captureIO is true", async () => {
    const flagSource = new FakeFlagSource();
    flagSource.handler = () => enabledFlag();
    const lfFetch = recordingFetch(() => ({ status: 200, body: {} }));
    const reins = createReins({
      flagSource,
      defaults: { ...DEFAULTS },
      prompts: gitPrompts({ dir: FIXTURE_PROMPTS }),
      langfuse: {
        publicKey: "pk",
        secretKey: "sk",
        baseUrl: "https://lf.test",
        fetch: lfFetch.fetch,
        captureIO: true,
      },
      logger: createLogger().logger,
    });

    const cfg = await reins.get("support_bot", { identity: "u" });
    await cfg.startRun().end({ input: "the question", output: "the answer" });
    await reins.flush();

    const body = JSON.stringify(lfFetch.calls[0]!.body);
    expect(body).toContain("the question");
    expect(body).toContain("the answer");
    await reins.close();
  });

  it("runs a custom onRun hook alongside langfuse, isolating hook failures", async () => {
    const flagSource = new FakeFlagSource();
    flagSource.handler = () => enabledFlag();
    const lfFetch = recordingFetch(() => ({ status: 200, body: {} }));
    const { logger, messages } = createLogger();
    const seen: RunRecord[] = [];
    const reins = createReins({
      flagSource,
      defaults: { ...DEFAULTS },
      prompts: gitPrompts({ dir: FIXTURE_PROMPTS }),
      langfuse: { publicKey: "pk", secretKey: "sk", baseUrl: "https://lf.test", fetch: lfFetch.fetch },
      onRun: (record) => {
        seen.push(record);
        throw new Error("custom hook boom");
      },
      logger,
    });

    const cfg = await reins.get("support_bot", { identity: "u" });
    await cfg.startRun().end({ score: 0.9 });
    await reins.flush();

    expect(seen).toHaveLength(1);
    expect(messages.warn.some((m) => m.includes("custom hook boom"))).toBe(true);
    // Langfuse still got the run despite the custom hook throwing.
    expect(lfFetch.calls.filter((c) => c.url.includes("/otel/"))).toHaveLength(1);
    await reins.close();
  });
});

describe("flush and close", () => {
  it("flush() drains the event sink, the collector and the flag source", async () => {
    const flagSource = new FakeFlagSource();
    flagSource.handler = () => enabledFlag();
    const eventSink = new FakeEventSink();
    const collectorFetch = recordingFetch(() => ({ status: 200 }));
    const reins = createReins({
      flagSource,
      eventSink,
      collector: { url: "https://control.test", apiKey: "k", fetch: collectorFetch.fetch },
      prompts: gitPrompts({ dir: FIXTURE_PROMPTS }),
      defaults: { ...DEFAULTS },
      logger: createLogger().logger,
    });

    const cfg = await reins.get("support_bot", { identity: "user_42" });
    await cfg.startRun().end({ score: 0.5 });
    await reins.flush();

    expect(eventSink.flushed).toBeGreaterThanOrEqual(1);
    expect(flagSource.flushed).toBeGreaterThanOrEqual(1);
    expect(collectorFetch.calls).toHaveLength(1);
    await reins.close();
  });

  it("flush() and close() survive sinks that throw synchronously", async () => {
    const flagSource = new FakeFlagSource();
    flagSource.handler = () => enabledFlag();
    flagSource.close = () => {
      throw new Error("sync close boom");
    };
    const { logger, messages } = createLogger();
    const reins = createReins({
      flagSource,
      eventSink: {
        trackExposure: () => {},
        trackMetric: () => {},
        flush: () => {
          throw new Error("sync flush boom");
        },
        close: () => {
          throw new Error("sync close boom");
        },
      },
      prompts: gitPrompts({ dir: FIXTURE_PROMPTS }),
      defaults: { ...DEFAULTS },
      logger,
    });

    const cfg = await reins.get("support_bot", { identity: "user_42" });
    await cfg.startRun().end({});
    await expect(reins.flush()).resolves.toBeUndefined();
    await expect(reins.close()).resolves.toBeUndefined();

    expect(messages.warn.some((m) => m.includes("sync flush boom"))).toBe(true);
    expect(messages.warn.some((m) => m.includes("sync close boom"))).toBe(true);
  });

  it("close() closes the backend and the collector, and is idempotent", async () => {
    const flagSource = new FakeFlagSource();
    flagSource.handler = () => enabledFlag();
    const eventSink = new FakeEventSink();
    const collectorFetch = recordingFetch(() => ({ status: 200 }));
    const reins = createReins({
      flagSource,
      eventSink,
      collector: { url: "https://control.test", apiKey: "k", fetch: collectorFetch.fetch },
      prompts: gitPrompts({ dir: FIXTURE_PROMPTS }),
      defaults: { ...DEFAULTS },
      logger: createLogger().logger,
    });

    const cfg = await reins.get("support_bot", { identity: "user_42" });
    await cfg.startRun().end({});
    await reins.close();
    await reins.close(); // no-op

    expect(flagSource.closed).toBe(true);
    expect(eventSink.closed).toBe(true);
    expect(collectorFetch.calls).toHaveLength(1); // final flush happened exactly once
  });

  it("leaves no ref'd timers behind, so the process can exit after createReins", async () => {
    const { timers, restore } = captureIntervals();
    try {
      const flagSource = new FakeFlagSource();
      flagSource.handler = () => enabledFlag();
      const { logger } = createLogger();
      const collectorFetch = recordingFetch(() => ({ status: 200 }));
      const reins = createReins({
        flagSource,
        collector: { url: "https://control.test", fetch: collectorFetch.fetch },
        prompts: gitPrompts({ dir: FIXTURE_PROMPTS }),
        defaults: { ...DEFAULTS },
        logger,
      });
      expect(timers.length).toBeGreaterThanOrEqual(1);
      for (const t of timers) {
        expect(t.hasRef()).toBe(false);
      }
      await reins.close();
    } finally {
      restore();
    }
  });
});

describe("strictRender config", () => {
  async function cfgWithStrict(strictRender: boolean) {
    const flagSource = new FakeFlagSource();
    flagSource.handler = () => enabledFlag(); // prompt support_bot@2 has {{tone}}
    const reins = createReins({
      flagSource,
      prompts: gitPrompts({ dir: FIXTURE_PROMPTS }),
      defaults: { ...DEFAULTS },
      strictRender,
      logger: createLogger().logger,
    });
    const cfg = await reins.get("support_bot", { identity: "u" });
    return { cfg, reins };
  }

  it("throws on missing vars when strictRender is true", async () => {
    const { cfg, reins } = await cfgWithStrict(true);
    expect(() => cfg.prompt.render({})).toThrow(/Missing prompt variable/);
    await reins.close();
  });

  it("renders missing vars as empty strings when strictRender is false", async () => {
    const { cfg, reins } = await cfgWithStrict(false);
    expect(cfg.prompt.render({})).toContain("Tone: .");
    await reins.close();
  });
});

describe("environment config", () => {
  it("writes the configured environment name into collector records", async () => {
    const flagSource = new FakeFlagSource();
    flagSource.handler = () => enabledFlag();
    const collectorFetch = recordingFetch(() => ({ status: 200 }));
    const reins = createReins({
      flagSource,
      collector: { url: "https://control.test", fetch: collectorFetch.fetch },
      prompts: gitPrompts({ dir: FIXTURE_PROMPTS }),
      defaults: { ...DEFAULTS },
      environment: "production",
      logger: createLogger().logger,
    });

    const cfg = await reins.get("support_bot", { identity: "u" });
    await cfg.startRun().end({});
    await reins.flush();

    const record = (collectorFetch.calls[0]!.body as { runs: RunRecord[] }).runs[0]!;
    expect(record.environment).toBe("production");
    await reins.close();
  });
});

describe("sessionTtlMs", () => {
  it("disables session caching when 0", async () => {
    const flagSource = new FakeFlagSource();
    flagSource.handler = () => enabledFlag();
    const reins = createReins({
      flagSource,
      prompts: gitPrompts({ dir: FIXTURE_PROMPTS }),
      defaults: { ...DEFAULTS },
      sessionTtlMs: 0,
      logger: createLogger().logger,
    });

    await reins.get("support_bot", { identity: "u", sessionId: "s" });
    await reins.get("support_bot", { identity: "u", sessionId: "s" });

    expect(flagSource.evaluations).toHaveLength(2);
    await reins.close();
  });
});
