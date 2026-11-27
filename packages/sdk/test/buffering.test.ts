import { describe, expect, it } from "vitest";
import { BatchSender, HttpEventSink } from "../src/index.js";
import type { SendOutcome } from "../src/index.js";
import type { WireEvent } from "../src/index.js";
import { createLogger, recordingFetch } from "./helpers.js";

const SENT: SendOutcome = { status: "sent" };
const DOWN: SendOutcome = { status: "retry", unavailable: true, reason: "service down" };

function makeSender<T>(opts: {
  send: (batch: T[], signal: AbortSignal) => Promise<SendOutcome>;
  maxBuffer?: number;
  maxBatchItems?: number;
  maxBatchBytes?: number;
  sizeOf?: (item: T) => number;
  dedupeKey?: (item: T) => string | undefined;
}) {
  const { logger, messages } = createLogger();
  const sender = new BatchSender<T>({
    name: "test",
    flushIntervalMs: 0,
    maxAttempts: 1,
    backoffMs: 1,
    send: opts.send,
    maxBuffer: opts.maxBuffer,
    maxBatchItems: opts.maxBatchItems,
    maxBatchBytes: opts.maxBatchBytes,
    sizeOf: opts.sizeOf,
    dedupeKey: opts.dedupeKey,
    logger,
  });
  return { sender, messages };
}

describe("BatchSender chunking", () => {
  it("splits flushes into batches of at most maxBatchItems", async () => {
    const sizes: number[] = [];
    const { sender } = makeSender<number>({
      send: async (batch) => {
        sizes.push(batch.length);
        return SENT;
      },
      maxBatchItems: 2,
    });
    for (let i = 0; i < 5; i++) {
      sender.push(i);
    }
    await sender.flush();
    expect(sizes).toEqual([2, 2, 1]);
  });

  it("splits by maxBatchBytes and always sends at least one item", async () => {
    const sizes: number[] = [];
    const { sender } = makeSender<number>({
      send: async (batch) => {
        sizes.push(batch.length);
        return SENT;
      },
      sizeOf: () => 100,
      maxBatchBytes: 250,
    });
    for (let i = 0; i < 5; i++) {
      sender.push(i);
    }
    await sender.flush();
    expect(sizes).toEqual([2, 2, 1]);

    const big: number[] = [];
    const { sender: sender2 } = makeSender<number>({
      send: async (batch) => {
        big.push(batch.length);
        return SENT;
      },
      sizeOf: () => 1_000,
      maxBatchBytes: 250,
    });
    sender2.push(1);
    sender2.push(2);
    await sender2.flush();
    expect(big).toEqual([1, 1]); // oversize items go alone, never wedge the queue
  });
});

describe("BatchSender buffer cap", () => {
  it("drops the oldest items past maxBuffer with a rate-limited warning", async () => {
    const sent: string[][] = [];
    let down = true;
    const { sender, messages } = makeSender<string>({
      send: async (batch) => {
        sent.push([...batch]);
        return down ? DOWN : SENT;
      },
      maxBuffer: 3,
    });

    sender.push("a");
    sender.push("b");
    sender.push("c");
    await sender.flush(); // kept: buffer [a,b,c], hasKeptBatch
    expect(messages.warn.some((m) => m.includes("keeping 3 item(s)"))).toBe(true);

    sender.push("d"); // full + kept batch -> drop oldest (a)
    sender.push("e"); // -> drop oldest (b)
    expect(sender.buffered).toBe(3);

    const fullWarnings = messages.warn.filter((m) => m.includes("buffer is full"));
    expect(fullWarnings).toHaveLength(1); // rate-limited: two drops, one warning

    down = false;
    await sender.flush();
    expect(sent[sent.length - 1]).toEqual(["c", "d", "e"]); // oldest dropped, order kept
  });

  it("flushes instead of dropping when the buffer fills while idle", async () => {
    const batches: string[][] = [];
    const { sender } = makeSender<string>({
      send: async (batch) => {
        batches.push([...batch]);
        return SENT;
      },
      maxBuffer: 2,
    });

    sender.push("a");
    sender.push("b");
    sender.push("c"); // buffer full, nothing in flight -> triggers a flush
    await sender.flush(); // queued behind the triggered flush

    expect(batches).toEqual([["a", "b"], ["c"]]);
  });
});

describe("BatchSender dedupe within a flush window", () => {
  const keyed = (k: string) => ({ key: k });

  it("dedupes identical items until they leave the buffer", async () => {
    const batches: Array<Array<{ key: string }>> = [];
    const { sender, messages } = makeSender<{ key: string }>({
      send: async (batch) => {
        batches.push([...batch]);
        return SENT;
      },
      dedupeKey: (item) => item.key,
    });

    sender.push(keyed("x"));
    sender.push(keyed("x")); // duplicate within the window
    sender.push(keyed("y"));
    expect(sender.buffered).toBe(2);
    expect(messages.debug.some((m) => m.includes("skipping a duplicate"))).toBe(true);

    await sender.flush();
    expect(batches[0]!.map((i) => i.key)).toEqual(["x", "y"]);

    sender.push(keyed("x")); // new window: sent again
    await sender.flush();
    expect(batches[1]!.map((i) => i.key)).toEqual(["x"]);
  });

  it("kept batches are deduped against items tracked while the batch was in flight", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { sender } = makeSender<{ key: string }>({
      send: async () => {
        await gate;
        return DOWN;
      },
      dedupeKey: (item) => item.key,
    });

    sender.push(keyed("x"));
    const flushing = sender.flush(); // takes [x] in flight; its key is forgotten
    sender.push(keyed("x")); // tracked during the flight: buffered as a new item
    expect(sender.buffered).toBe(1);

    release();
    await flushing; // kept -> restored ahead of the new item, deduped
    expect(sender.buffered).toBe(1); // the kept copy wins, the duplicate is dropped
  });
});

describe("BatchSender robustness", () => {
  it("treats a throwing send callback as a retryable outage", async () => {
    const { sender, messages } = makeSender<number>({
      send: () => {
        throw new Error("buggy sink");
      },
    });
    sender.push(1);
    await expect(sender.flush()).resolves.toBeUndefined();
    expect(messages.warn.some((m) => m.includes("buggy sink"))).toBe(true);
  });
});

/** A fetch that never responds except to abort. */
function hangingFetch(calls: string[]): typeof globalThis.fetch {
  return ((input: unknown, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      calls.push(String(input));
      const signal = init?.signal;
      if (signal?.aborted) {
        reject(new DOMException("Aborted", "AbortError"));
        return;
      }
      signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), {
        once: true,
      });
    })) as typeof globalThis.fetch;
}

describe("HttpEventSink timeouts", () => {
  it("times out a hanging request and keeps the batch (unavailable)", async () => {
    const calls: string[] = [];
    const { logger, messages } = createLogger();
    const sink = new HttpEventSink({
      eventsUrl: "https://fs.test/api/",
      environmentKey: "k",
      fetch: hangingFetch(calls),
      logger,
      flushIntervalMs: 0,
      maxAttempts: 1,
      backoffMs: 1,
      requestTimeoutMs: 30,
    });

    const start = Date.now();
    sink.trackMetric({ name: "a", identifier: "u", value: 1 });
    await expect(sink.flush()).resolves.toBeUndefined();

    expect(Date.now() - start).toBeLessThan(5_000);
    expect(messages.warn.some((m) => m.includes("keeping 1 item(s)"))).toBe(true);
    await sink.close(100);
  });

  it("close(timeoutMs) aborts the request in flight and never blocks longer", async () => {
    const calls: string[] = [];
    const { logger, messages } = createLogger();
    const sink = new HttpEventSink({
      eventsUrl: "https://fs.test/api/",
      environmentKey: "k",
      fetch: hangingFetch(calls),
      logger,
      flushIntervalMs: 0,
      maxAttempts: 3,
      backoffMs: 5_000, // long backoff: only the abort can wake it
      requestTimeoutMs: 60_000,
    });

    sink.trackMetric({ name: "a", identifier: "u", value: 1 });
    const start = Date.now();
    await expect(sink.close(80)).resolves.toBeUndefined();

    expect(Date.now() - start).toBeLessThan(5_000);
    expect(messages.warn.some((m) => m.includes("close() timed out after 80ms"))).toBe(true);
  });
});

describe("HttpEventSink batching on the wire", () => {
  const ok = () => ({ status: 200, body: {} });

  function makeSink(handler: Parameters<typeof recordingFetch>[0], opts: { maxBatchItems?: number } = {}) {
    const { logger, messages } = createLogger();
    const { calls, fetch } = recordingFetch(handler);
    const sink = new HttpEventSink({
      eventsUrl: "https://fs.test/api/",
      environmentKey: "k",
      fetch,
      logger,
      flushIntervalMs: 0,
      maxAttempts: 1,
      backoffMs: 1,
      maxBatchItems: opts.maxBatchItems,
    });
    return { sink, calls, messages };
  }

  const exposure = (experimentId = 7) => ({
    featureName: "ai_support_bot",
    identifier: "user_42",
    variantKey: "candidate",
    experimentId,
  });

  it("dedupes identical exposures within a flush window (official behaviour)", async () => {
    const { sink, calls } = makeSink(ok);

    sink.trackExposure(exposure());
    sink.trackExposure(exposure()); // identical: deduped
    sink.trackExposure(exposure(8)); // different experiment: kept
    await sink.flush();

    expect(calls).toHaveLength(1);
    const events = (calls[0]!.body as { events: WireEvent[] }).events;
    expect(events.filter((e) => e.event === "$flag_exposure")).toHaveLength(2);
    expect(events.map((e) => e.metadata.experiment_id)).toEqual([7, 8]);

    await sink.close();
  });

  it("splits large flushes into bounded POSTs", async () => {
    const { sink, calls } = makeSink(ok, { maxBatchItems: 2 });

    for (let i = 0; i < 5; i++) {
      sink.trackMetric({ name: `m${i}`, identifier: "u", value: i });
    }
    await sink.flush();

    expect(calls).toHaveLength(3);
    const sizes = calls.map((c) => (c.body as { events: WireEvent[] }).events.length);
    expect(sizes).toEqual([2, 2, 1]);
    await sink.close();
  });
});
