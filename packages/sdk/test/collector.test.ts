import { describe, expect, it } from "vitest";
import { CollectorSink } from "../src/index.js";
import type { RunRecord } from "../src/wire.js";
import { captureIntervals, createLogger, recordingFetch } from "./helpers.js";

function record(overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    id: "run-1",
    config_key: "support_bot",
    feature: "ai_support_bot",
    variant: "baseline",
    environment: "development",
    identity_hash: "a".repeat(64),
    session_id: null,
    latency_ms: 12,
    input_tokens: null,
    output_tokens: null,
    cost_usd: null,
    error: false,
    score: null,
    ts: new Date().toISOString(),
    ...overrides,
  };
}

function makeSink(
  handler: Parameters<typeof recordingFetch>[0],
  opts: { apiKey?: string; maxAttempts?: number; flushIntervalMs?: number } = {},
) {
  const { logger, messages } = createLogger();
  const { calls, fetch } = recordingFetch(handler);
  const sink = new CollectorSink({
    url: "https://control.test/",
    apiKey: opts.apiKey,
    fetch,
    logger,
    flushIntervalMs: opts.flushIntervalMs ?? 0,
    maxAttempts: opts.maxAttempts,
    backoffMs: 1,
  });
  return { sink, calls, messages };
}

const ok = () => ({ status: 200, body: { stored: 1 } });

describe("CollectorSink", () => {
  it("posts batched run records to /v1/runs with a bearer key", async () => {
    const { sink, calls } = makeSink(ok, { apiKey: "secret" });

    sink.push(record({ id: "run-1" }));
    sink.push(record({ id: "run-2" }));
    await sink.flush();

    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.method).toBe("POST");
    expect(call.url).toBe("https://control.test/v1/runs");
    expect(call.headers["authorization"]).toBe("Bearer secret");
    expect(call.headers["content-type"]).toBe("application/json; charset=utf-8");
    const runs = (call.body as { runs: RunRecord[] }).runs;
    expect(runs.map((r) => r.id)).toEqual(["run-1", "run-2"]);
  });

  it("omits the Authorization header when no key is configured", async () => {
    const { sink, calls } = makeSink(ok);

    sink.push(record());
    await sink.flush();

    expect(calls[0]!.headers["authorization"]).toBeUndefined();
  });

  it("retries a 503 and then succeeds", async () => {
    let n = 0;
    const { sink, calls } = makeSink(() => (n++ === 0 ? { status: 503 } : ok()));

    sink.push(record());
    await sink.flush();

    expect(calls).toHaveLength(2);
  });

  it("keeps the batch for the next flush on network errors, without throwing", async () => {
    const { sink, calls, messages } = makeSink(
      () => {
        throw new TypeError("fetch failed");
      },
      { maxAttempts: 2 },
    );

    sink.push(record());
    await expect(sink.flush()).resolves.toBeUndefined();

    expect(calls).toHaveLength(2);
    expect(messages.warn.some((m) => m.includes("keeping 1 item(s) for the next flush"))).toBe(true);
  });

  it("latches on 401/403: logs once and stops sending", async () => {
    const { sink, calls, messages } = makeSink(() => ({ status: 403 }), { apiKey: "bad" });

    sink.push(record({ id: "run-1" }));
    await sink.flush();

    expect(calls).toHaveLength(1);
    expect(messages.error.some((m) => m.includes("refused the API key"))).toBe(true);

    // Latched: nothing further is posted.
    sink.push(record({ id: "run-2" }));
    await sink.flush();

    expect(calls).toHaveLength(1);
    expect(messages.error.filter((m) => m.includes("refused the API key"))).toHaveLength(1);
  });

  it("drops other non-retryable statuses without retrying", async () => {
    const { sink, calls, messages } = makeSink(() => ({ status: 422 }));

    sink.push(record());
    await sink.flush();

    expect(calls).toHaveLength(1);
    expect(messages.warn.some((m) => m.includes("rejected") && m.includes("dropping 1 item"))).toBe(
      true,
    );
  });

  it("close() flushes remaining records", async () => {
    const { sink, calls } = makeSink(ok);

    sink.push(record());
    await sink.close();

    expect(calls).toHaveLength(1);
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
