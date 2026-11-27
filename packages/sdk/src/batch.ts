import type { Logger } from "./types.js";

/** The result of posting one batch, as reported by the sink's `send` callback. */
export type SendOutcome =
  | { status: "sent" }
  /** Failed in a retryable way. `unavailable` marks the service as down (network error, timeout,
   *  408/429/502/503/504): the batch is kept for the next flush after the last attempt. */
  | { status: "retry"; unavailable: boolean; reason: string }
  /** Failed in a way that will never succeed (e.g. 4xx): drop the batch now. */
  | { status: "drop"; reason: string };

export interface BatchSenderOptions<T> {
  /** Human-readable name used in log lines, e.g. "flagsmith events". */
  name: string;
  /** Milliseconds between automatic flushes. 0 disables the timer. */
  flushIntervalMs: number;
  /** Total attempts per batch before it is dropped or kept. Default 3. */
  maxAttempts?: number;
  /** Base backoff in milliseconds, doubled per attempt with full jitter. Default 250. */
  backoffMs?: number;
  /** Maximum buffered items. When full, the oldest item is dropped (rate-limited warning).
   *  Default 1 000, mirroring the official Flagsmith EventProcessor. */
  maxBuffer?: number;
  /** Maximum items per posted batch. Default 500. */
  maxBatchItems?: number;
  /** Maximum approximate body bytes per posted batch. Default 1.5 MiB (the API limit is 2 MiB). */
  maxBatchBytes?: number;
  /** Byte estimate for one item. Default: UTF-8 length of its JSON encoding. */
  sizeOf?: (item: T) => number;
  /**
   * Key for deduplicating items within a flush window (the official SDK dedupes exposures this
   * way). Return undefined for items that are never deduplicated.
   */
  dedupeKey?: (item: T) => string | undefined;
  /** Post one batch. Never throw: report failures via the returned SendOutcome. */
  send: (batch: T[], signal: AbortSignal) => Promise<SendOutcome>;
  logger: Logger;
}

const DEFAULT_MAX_BUFFER = 1_000;
const DEFAULT_MAX_BATCH_ITEMS = 500;
const DEFAULT_MAX_BATCH_BYTES = 1_500_000;
const DROP_WARN_INTERVAL_MS = 5_000;

export function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

const defaultSizeOf = <T>(item: T): number => Buffer.byteLength(JSON.stringify(item), "utf8");

/**
 * Buffers items and posts them in bounded batches on a timer or on demand, modelled on the
 * official Flagsmith SDK's EventProcessor:
 * - the buffer is capped (`maxBuffer`); when full, the oldest item is dropped with a
 *   rate-limited warning, unless nothing is in flight — then a flush is triggered instead;
 * - identical items (by `dedupeKey`) are deduplicated within a flush window;
 * - flushes are serialised, retried with jittered backoff, and split into chunks of at most
 *   `maxBatchItems` items and `maxBatchBytes` bytes;
 * - a batch that still fails after `maxAttempts` is kept for the next flush when the service
 *   looked unavailable, and dropped otherwise;
 * - nothing ever throws into the calling application; the flush timer is unref'd.
 */
export class BatchSender<T> {
  private readonly name: string;
  private readonly maxAttempts: number;
  private readonly backoffMs: number;
  private readonly maxBuffer: number;
  private readonly maxBatchItems: number;
  private readonly maxBatchBytes: number;
  private readonly sizeOf: (item: T) => number;
  private readonly dedupeKey?: (item: T) => string | undefined;
  private readonly send: (batch: T[], signal: AbortSignal) => Promise<SendOutcome>;
  private readonly logger: Logger;

  private buffer: T[] = [];
  /** Dedupe keys of the items currently in {@link buffer}, kept in sync with it. */
  private seenKeys = new Set<string>();
  /** Set while the buffer starts with a batch kept from a failed flush. */
  private hasKeptBatch = false;
  private timer?: NodeJS.Timeout;
  /** The last flush requested, which every new flush runs after. Never rejects. */
  private flushing: Promise<void> = Promise.resolve();
  private pendingFlushes = 0;
  private closed = false;
  private abortController = new AbortController();
  private droppedSinceWarn = 0;
  private lastDropWarnAt = 0;

  constructor(opts: BatchSenderOptions<T>) {
    this.name = opts.name;
    this.maxAttempts = Math.max(1, opts.maxAttempts ?? 3);
    this.backoffMs = Math.max(1, opts.backoffMs ?? 250);
    this.maxBuffer = Math.max(1, opts.maxBuffer ?? DEFAULT_MAX_BUFFER);
    this.maxBatchItems = Math.max(1, opts.maxBatchItems ?? DEFAULT_MAX_BATCH_ITEMS);
    this.maxBatchBytes = Math.max(1, opts.maxBatchBytes ?? DEFAULT_MAX_BATCH_BYTES);
    this.sizeOf = opts.sizeOf ?? defaultSizeOf;
    this.dedupeKey = opts.dedupeKey;
    this.send = opts.send;
    this.logger = opts.logger;

    const interval = opts.flushIntervalMs;
    if (interval > 0) {
      this.timer = setInterval(() => {
        // A tick must not queue flushes behind one that is still retrying.
        if (this.pendingFlushes === 0) {
          void this.flush();
        }
      }, interval);
      this.timer.unref?.();
    }
  }

  get buffered(): number {
    return this.buffer.length;
  }

  push(item: T): void {
    if (this.closed) {
      this.logger.warn(`reins: ${this.name}: dropping an item because the sender is closed`);
      return;
    }
    const key = this.dedupeKey?.(item);
    if (key !== undefined && this.seenKeys.has(key)) {
      this.logger.debug(`reins: ${this.name}: skipping a duplicate item in this flush window`);
      return;
    }
    if (this.buffer.length >= this.maxBuffer) {
      if (this.pendingFlushes === 0 && !this.hasKeptBatch) {
        // Takes the full buffer at once, so the new item starts the next batch.
        void this.flush();
      } else {
        this.forget(this.buffer.shift());
        this.warnDropped(1);
      }
    }
    if (key !== undefined) {
      this.seenKeys.add(key);
    }
    this.buffer.push(item);
  }

  /** Post everything buffered so far. Resolves once sent, dropped, or kept. Never rejects. */
  flush(): Promise<void> {
    if (this.closed) {
      return this.flushing;
    }
    return this.queueFlush();
  }

  /** Stop the timer and post whatever remains. Items pushed afterwards are dropped. */
  async close(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    if (this.closed) {
      return;
    }
    this.closed = true;
    await this.queueFlush();
  }

  /** Abort any request and backoff in flight; buffered items stay buffered (or are dropped by the
   *  flush in progress). Used when close() times out. */
  abort(): void {
    this.abortController.abort();
  }

  get aborted(): boolean {
    return this.abortController.signal.aborted;
  }

  private queueFlush(): Promise<void> {
    const run = () =>
      this.sendBuffer().finally(() => {
        this.pendingFlushes--;
      });
    const flush = this.pendingFlushes++ === 0 ? run() : this.flushing.then(run);
    this.flushing = flush;
    return flush;
  }

  private async sendBuffer(): Promise<void> {
    while (this.buffer.length > 0) {
      if (this.aborted) {
        return;
      }
      const chunk = this.takeChunk();
      const outcome = await this.sendWithRetries(chunk);
      if (outcome === "kept") {
        this.restoreKept(chunk);
        return;
      }
      // "sent" and "dropped" both continue with whatever remains buffered.
    }
    this.hasKeptBatch = false;
  }

  private takeChunk(): T[] {
    const chunk: T[] = [];
    let bytes = 0;
    while (this.buffer.length > 0 && chunk.length < this.maxBatchItems) {
      const next = this.buffer[0]!;
      const size = this.sizeOf(next);
      if (chunk.length > 0 && bytes + size > this.maxBatchBytes) {
        break;
      }
      chunk.push(this.buffer.shift()!);
      this.forget(next);
      bytes += size;
    }
    return chunk;
  }

  /** Put a kept batch back ahead of the items buffered since, within the buffer's capacity. */
  private restoreKept(chunk: T[]): void {
    const merged = [...chunk, ...this.buffer];
    this.buffer = [];
    this.seenKeys.clear();
    for (const item of merged) {
      const key = this.dedupeKey?.(item);
      if (key !== undefined) {
        if (this.seenKeys.has(key)) {
          continue;
        }
        this.seenKeys.add(key);
      }
      this.buffer.push(item);
    }
    const overflow = this.buffer.length - this.maxBuffer;
    if (overflow > 0) {
      const dropped = this.buffer.splice(0, overflow);
      for (const item of dropped) {
        this.forget(item);
      }
      this.warnDropped(overflow);
    }
    this.hasKeptBatch = true;
  }

  private async sendWithRetries(chunk: T[]): Promise<"sent" | "dropped" | "kept"> {
    for (let attempt = 1; ; attempt++) {
      if (this.aborted) {
        return "dropped";
      }
      let outcome: SendOutcome;
      try {
        outcome = await this.send(chunk, this.abortController.signal);
      } catch (err) {
        // A throwing send callback is treated as a retryable outage.
        outcome = { status: "retry", unavailable: true, reason: errMessage(err) };
      }
      if (outcome.status === "sent") {
        return "sent";
      }
      if (outcome.status === "drop") {
        this.logger.warn(`reins: ${this.name}: ${outcome.reason}; dropping ${chunk.length} item(s)`);
        return "dropped";
      }
      if (attempt >= this.maxAttempts) {
        if (outcome.unavailable) {
          this.logger.warn(
            `reins: ${this.name}: ${outcome.reason} after ${attempt} attempt(s); keeping ${chunk.length} item(s) for the next flush`,
          );
          return "kept";
        }
        this.logger.warn(
          `reins: ${this.name}: ${outcome.reason} after ${attempt} attempt(s); dropping ${chunk.length} item(s)`,
        );
        return "dropped";
      }
      // Full jitter: any wait up to the backoff, which doubles with each retry.
      await this.delay(Math.random() * this.backoffMs * 2 ** (attempt - 1));
    }
  }

  private delay(ms: number): Promise<void> {
    const signal = this.abortController.signal;
    return new Promise<void>((resolve) => {
      if (signal.aborted) {
        return resolve();
      }
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(timer);
        resolve();
      };
      signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  private forget(item: T | undefined): void {
    if (item === undefined) {
      return;
    }
    const key = this.dedupeKey?.(item);
    if (key !== undefined) {
      this.seenKeys.delete(key);
    }
  }

  private warnDropped(count: number): void {
    this.droppedSinceWarn += count;
    const now = Date.now();
    if (now - this.lastDropWarnAt >= DROP_WARN_INTERVAL_MS) {
      this.logger.warn(
        `reins: ${this.name}: buffer is full (${this.maxBuffer} items); dropped ${this.droppedSinceWarn} oldest item(s)`,
      );
      this.droppedSinceWarn = 0;
      this.lastDropWarnAt = now;
    }
  }
}

/** Combine abort signals without AbortSignal.any (kept for maximal lib compatibility). */
export function linkSignals(...signals: AbortSignal[]): AbortSignal {
  const controller = new AbortController();
  for (const signal of signals) {
    if (signal.aborted) {
      controller.abort();
      break;
    }
    signal.addEventListener("abort", () => controller.abort(), { once: true });
  }
  return controller.signal;
}
