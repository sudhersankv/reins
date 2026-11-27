import { describe, expect, it } from "vitest";
import { FLAG_EXPOSURE_EVENT, FLAGSMITH_SDK_USER_AGENT, HttpEventSink } from "../src/index.js";
import type { WireEvent } from "../src/index.js";
import { captureIntervals, createLogger, recordingFetch } from "./helpers.js";

function makeSink(
  handler: Parameters<typeof recordingFetch>[0],
  opts: { flushIntervalMs?: number; maxAttempts?: number; backoffMs?: number } = {},
) {
  const { logger, messages } = createLogger();
  const { calls, fetch } = recordingFetch(handler);
  const sink = new HttpEventSink({
    eventsUrl: "https://fs.test/api/",
    environmentKey: "ser.test-key",
    fetch,
    logger,
    flushIntervalMs: opts.flushIntervalMs ?? 0, // manual flush in tests
    maxAttempts: opts.maxAttempts,
    backoffMs: opts.backoffMs ?? 1,
  });
  return { sink, calls, messages };
}

const ok = () => ({ status: 200, body: {} });

describe("HttpEventSink", () => {
  it("posts metric events in the official SDK payload format", async () => {
    const { sink, calls } = makeSink(ok);

    sink.trackMetric({ name: "ai_support_bot__quality", identifier: "user_42", value: 0.86 });
    await sink.flush();

    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.method).toBe("POST");
    expect(call.url).toBe("https://fs.test/api/v1/events");
    expect(call.headers["x-environment-key"]).toBe("ser.test-key");
    expect(call.headers["content-type"]).toBe("application/json; charset=utf-8");
    // The ingestion pipeline reads SDK language/version from this header: report the underlying
    // Flagsmith Node SDK; reins identifies itself in User-Agent and metadata.sdk_version.
    expect(call.headers["flagsmith-sdk-user-agent"]).toBe(FLAGSMITH_SDK_USER_AGENT);
    expect(call.headers["flagsmith-sdk-user-agent"]).toMatch(/^flagsmith-nodejs\//);
    expect(call.headers["user-agent"]).toMatch(/^reins\//);

    const events = (call.body as { events: WireEvent[] }).events;
    expect(events).toHaveLength(1);
    const e = events[0]!;
    expect(e.event).toBe("ai_support_bot__quality");
    expect(e.feature_name).toBeNull();
    expect(e.identifier).toBe("user_42");
    expect(e.value).toBe("0.86"); // stringified, as the official SDK does
    expect(e.traits).toBeNull();
    expect(e.metadata.sdk_version).toBeDefined();
    expect(typeof e.timestamp).toBe("number");
  });

  it("posts exposures as $flag_exposure with feature name, variant and experiment id", async () => {
    const { sink, calls } = makeSink(ok);

    sink.trackExposure({
      featureName: "ai_support_bot",
      identifier: "user_42",
      variantKey: "candidate",
      experimentId: 7,
      traits: { plan: "pro" },
    });
    await sink.flush();

    const events = (calls[0]!.body as { events: WireEvent[] }).events;
    expect(events).toHaveLength(1);
    const e = events[0]!;
    expect(e.event).toBe(FLAG_EXPOSURE_EVENT);
    expect(e.feature_name).toBe("ai_support_bot");
    expect(e.identifier).toBe("user_42");
    expect(e.value).toBe("candidate");
    expect(e.traits).toEqual({ plan: "pro" });
    expect(e.metadata.experiment_id).toBe(7);
  });

  it("batches several events into one POST", async () => {
    const { sink, calls } = makeSink(ok);

    sink.trackMetric({ name: "a", identifier: "u", value: 1 });
    sink.trackMetric({ name: "b", identifier: "u", value: 2 });
    sink.trackExposure({ featureName: "ai_x", identifier: "u", variantKey: "v" });
    await sink.flush();

    expect(calls).toHaveLength(1);
    expect((calls[0]!.body as { events: WireEvent[] }).events).toHaveLength(3);
  });

  it("nulls out missing values and handles occurrence events", async () => {
    const { sink, calls } = makeSink(ok);

    sink.trackMetric({ name: "ai_support_bot__error", identifier: "user_42", value: null });
    await sink.flush();

    expect((calls[0]!.body as { events: WireEvent[] }).events[0]!.value).toBeNull();
  });

  it("retries a retryable status and then succeeds", async () => {
    let n = 0;
    const { sink, calls, messages } = makeSink(() => (n++ === 0 ? { status: 503 } : ok()));

    sink.trackMetric({ name: "a", identifier: "u", value: 1 });
    await sink.flush();

    expect(calls).toHaveLength(2);
    expect(messages.warn.some((m) => m.includes("dropping"))).toBe(false);
  });

  it("drops the batch after maxAttempts and logs, without throwing", async () => {
    const { sink, calls, messages } = makeSink(() => ({ status: 500 }), { maxAttempts: 2 });

    sink.trackMetric({ name: "a", identifier: "u", value: 1 });
    await expect(sink.flush()).resolves.toBeUndefined();

    expect(calls).toHaveLength(2);
    expect(messages.warn.some((m) => m.includes("dropping 1 item"))).toBe(true);
  });

  it("drops non-retryable statuses without retrying", async () => {
    const { sink, calls, messages } = makeSink(() => ({ status: 400 }));

    sink.trackMetric({ name: "a", identifier: "u", value: 1 });
    await sink.flush();

    expect(calls).toHaveLength(1);
    expect(messages.warn.some((m) => m.includes("rejected") && m.includes("dropping 1 item"))).toBe(
      true,
    );
  });

  it("stops sending after the environment key is refused (401/403)", async () => {
    const { sink, calls, messages } = makeSink(() => ({ status: 401 }));

    sink.trackMetric({ name: "a", identifier: "u", value: 1 });
    await sink.flush();
    sink.trackMetric({ name: "b", identifier: "u", value: 2 });
    await sink.flush();

    expect(calls).toHaveLength(1);
    expect(messages.error.some((m) => m.includes("refused the environment key"))).toBe(true);
  });

  it("keeps the batch for the next flush on network errors (service unavailable)", async () => {
    const { sink, calls, messages } = makeSink(() => {
      throw new TypeError("fetch failed");
    }, { maxAttempts: 2 });

    sink.trackMetric({ name: "a", identifier: "u", value: 1 });
    await expect(sink.flush()).resolves.toBeUndefined();

    expect(calls).toHaveLength(2);
    expect(messages.warn.some((m) => m.includes("keeping 1 item(s) for the next flush"))).toBe(true);
  });

  it("close() flushes remaining events and stops accepting new ones", async () => {
    const { sink, calls, messages } = makeSink(ok);

    sink.trackMetric({ name: "a", identifier: "u", value: 1 });
    await sink.close();
    expect(calls).toHaveLength(1);

    sink.trackMetric({ name: "b", identifier: "u", value: 2 });
    await sink.close();
    expect(calls).toHaveLength(1);
    expect(messages.warn.some((m) => m.includes("closed"))).toBe(true);
  });

  it("unrefs its flush timer so the process can exit", async () => {
    const { timers, restore } = captureIntervals();
    try {
      const { sink } = makeSink(ok, { flushIntervalMs: 60_000 });
      expect(timers).toHaveLength(1);
      expect(timers[0]!.hasRef()).toBe(false);
      await sink.close();
    } finally {
      restore();
    }
  });
});
