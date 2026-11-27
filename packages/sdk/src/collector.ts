import { BatchSender, linkSignals, type SendOutcome } from "./batch.js";
import { joinUrl } from "./events.js";
import type { Logger } from "./types.js";
import type { RunRecord, RunsBatchPayload } from "./wire.js";

const RETRYABLE_STATUSES = new Set([408, 429, 500, 502, 503, 504]);
const UNAVAILABLE_STATUSES = new Set([408, 429, 502, 503, 504]);
const DEFAULT_CLOSE_TIMEOUT_MS = 5_000;

export interface CollectorSinkOptions {
  /** Base URL of the control service, e.g. "https://reins-control.fly.dev". */
  url: string;
  /** Bearer key sent as `Authorization`. Optional for local development. */
  apiKey?: string;
  fetch?: typeof fetch;
  logger: Logger;
  flushIntervalMs?: number;
  maxAttempts?: number;
  /** Base retry backoff in ms (mainly for tests). */
  backoffMs?: number;
  requestTimeoutMs?: number;
  /** Maximum buffered records; the oldest is dropped past this. Default 1 000. */
  maxBuffer?: number;
  /** Maximum records per POST. Default 500. */
  maxBatchItems?: number;
  /** Maximum approximate body bytes per POST. Default 1.5 MiB. */
  maxBatchBytes?: number;
}

/**
 * Batches run records to the Reins control service: `POST {url}/v1/runs` with
 * `Authorization: Bearer <apiKey>` and body `{ runs: RunRecord[] }`. The buffer is capped,
 * batches are bounded, failures are retried with backoff, batches are kept when the collector
 * looks unavailable, and everything else is logged and dropped — never thrown to the caller.
 * A refused API key (401/403) latches: nothing further is sent.
 */
export class CollectorSink {
  private readonly runsApi: string;
  private readonly apiKey?: string;
  private readonly fetchImpl: typeof fetch;
  private readonly logger: Logger;
  private readonly requestTimeoutMs: number;
  private readonly sender: BatchSender<RunRecord>;
  /** Set once the collector refuses the API key; nothing is sent afterwards. */
  private unauthorised = false;

  constructor(opts: CollectorSinkOptions) {
    this.runsApi = joinUrl(opts.url, "v1/runs");
    this.apiKey = opts.apiKey;
    this.fetchImpl = opts.fetch ?? fetch;
    this.logger = opts.logger;
    this.requestTimeoutMs = opts.requestTimeoutMs ?? 10_000;
    this.sender = new BatchSender<RunRecord>({
      name: "reins collector",
      flushIntervalMs: opts.flushIntervalMs ?? 5_000,
      maxAttempts: opts.maxAttempts,
      backoffMs: opts.backoffMs,
      maxBuffer: opts.maxBuffer,
      maxBatchItems: opts.maxBatchItems,
      maxBatchBytes: opts.maxBatchBytes,
      send: (batch, signal) => this.post(batch, signal),
      logger: opts.logger,
    });
  }

  push(record: RunRecord): void {
    if (this.unauthorised) {
      return;
    }
    this.sender.push(record);
  }

  flush(): Promise<void> {
    return this.sender.flush();
  }

  /**
   * Stop the timer and post what remains, waiting at most `timeoutMs` (default 5 s). On timeout
   * the request in flight is aborted and remaining records are dropped.
   */
  async close(timeoutMs: number = DEFAULT_CLOSE_TIMEOUT_MS): Promise<void> {
    const closing = this.sender.close();
    if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
      return closing;
    }
    let timer: NodeJS.Timeout | undefined;
    const expired = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(true), timeoutMs);
      timer.unref?.();
    });
    const timedOut = await Promise.race([closing.then(() => false), expired]);
    clearTimeout(timer);
    if (timedOut) {
      this.sender.abort();
      this.logger.warn(
        `reins: collector: close() timed out after ${timeoutMs}ms; dropping buffered runs`,
      );
    }
  }

  private async post(batch: RunRecord[], signal: AbortSignal): Promise<SendOutcome> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json; charset=utf-8",
    };
    if (this.apiKey) {
      headers["Authorization"] = `Bearer ${this.apiKey}`;
    }
    const body: RunsBatchPayload = { runs: batch };
    let response: Response;
    try {
      response = await this.fetchImpl(this.runsApi, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: linkSignals(AbortSignal.timeout(this.requestTimeoutMs), signal),
      });
    } catch (err) {
      return { status: "retry", unavailable: true, reason: `collector POST failed: ${String(err)}` };
    }
    if (response.status >= 200 && response.status < 300) {
      return { status: "sent" };
    }
    if (response.status === 401 || response.status === 403) {
      // A bad key will never succeed: latch and stop sending.
      this.unauthorised = true;
      this.logger.error(
        `reins: collector refused the API key with status ${response.status}; no longer sending runs`,
      );
      return { status: "drop", reason: `API key refused with status ${response.status}` };
    }
    if (RETRYABLE_STATUSES.has(response.status)) {
      return {
        status: "retry",
        unavailable: UNAVAILABLE_STATUSES.has(response.status),
        reason: `collector POST returned status ${response.status}`,
      };
    }
    return {
      status: "drop",
      reason: `collector rejected the batch with status ${response.status}`,
    };
  }
}
