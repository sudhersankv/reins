import { BatchSender, linkSignals, type SendOutcome } from "./batch.js";
import { VERSION } from "./version.js";
import type {
  EventSink,
  ExposureEvent,
  Logger,
  MetricEvent,
  TraitValue,
} from "./types.js";

/** The only `$`-prefixed event name an SDK is allowed to send (mirrors the official SDK). */
export const FLAG_EXPOSURE_EVENT = "$flag_exposure";

/** User agent identifying this SDK in the User-Agent header. */
export const EVENTS_USER_AGENT = `reins/${VERSION}`;

/**
 * Version of the underlying Flagsmith Node SDK (`@flagsmith/nodejs`), reported in the
 * `Flagsmith-SDK-User-Agent` header — the events ingestion pipeline reads the SDK language and
 * version from it. Keep in sync with package.json dependencies.
 */
export const FLAGSMITH_SDK_USER_AGENT = "flagsmith-nodejs/9.5.0";

/** Statuses after which a batch is retried (mirrors the official SDK). */
const RETRYABLE_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

/** Statuses meaning the events API is unavailable: the batch is kept for the next flush. */
const UNAVAILABLE_STATUSES = new Set([408, 429, 502, 503, 504]);

/** Default upper bound for close() waiting on the final flush. */
const DEFAULT_CLOSE_TIMEOUT_MS = 5_000;

/**
 * One event as POSTed to the Flagsmith events API. Field names match the official SDK's
 * `FlagsmithEvent` exactly (see flagsmith-nodejs-client `sdk/events.ts`).
 */
export interface WireEvent {
  event: string;
  feature_name: string | null;
  identifier: string | null;
  /** Always stringified, as the official SDK does. */
  value: string | null;
  traits: Record<string, TraitValue> | null;
  metadata: Record<string, unknown>;
  /** Epoch milliseconds at which the event was buffered. */
  timestamp: number;
}

function exposureToWire(e: ExposureEvent): WireEvent {
  return {
    event: FLAG_EXPOSURE_EVENT,
    feature_name: e.featureName,
    identifier: e.identifier,
    value: e.variantKey ?? null,
    traits: e.traits ?? null,
    metadata:
      e.experimentId !== undefined
        ? { experiment_id: e.experimentId, sdk_version: VERSION }
        : { sdk_version: VERSION },
    timestamp: Date.now(),
  };
}

function metricToWire(e: MetricEvent): WireEvent {
  return {
    event: e.name,
    feature_name: null,
    identifier: e.identifier,
    value: e.value === undefined || e.value === null ? null : String(e.value),
    traits: null,
    metadata: { ...(e.metadata ?? {}), sdk_version: VERSION },
    timestamp: Date.now(),
  };
}

/**
 * The key identical exposures share within one flush window, or undefined for any other event
 * (mirrors the official SDK's exposureKeyOf).
 */
function exposureKeyOf(event: WireEvent): string | undefined {
  if (event.event !== FLAG_EXPOSURE_EVENT) {
    return undefined;
  }
  return JSON.stringify([
    event.event,
    event.feature_name,
    event.identifier,
    event.value,
    event.metadata["experiment_id"] ?? null,
  ]);
}

/** Join a base URL and a path with exactly one slash. */
export function joinUrl(base: string, path: string): string {
  return (base.endsWith("/") ? base : `${base}/`) + path.replace(/^\/+/, "");
}

/**
 * A sink that drops everything. Used when a flag source is injected without an event sink.
 */
export class NullEventSink implements EventSink {
  trackExposure(): void {}
  trackMetric(): void {}
  flush(): Promise<void> {
    return Promise.resolve();
  }
  close(): Promise<void> {
    return Promise.resolve();
  }
}

export interface HttpEventSinkOptions {
  /** Events API base, e.g. "https://flagsmith.example.com/api/". `v1/events` is appended. */
  eventsUrl: string;
  environmentKey: string;
  fetch?: typeof fetch;
  logger: Logger;
  flushIntervalMs?: number;
  maxAttempts?: number;
  /** Base retry backoff in ms (mainly for tests). */
  backoffMs?: number;
  requestTimeoutMs?: number;
  /** Maximum buffered events; the oldest is dropped past this. Default 1 000. */
  maxBuffer?: number;
  /** Maximum events per POST. Default 500. */
  maxBatchItems?: number;
  /** Maximum approximate body bytes per POST. Default 1.5 MiB. */
  maxBatchBytes?: number;
}

/**
 * Posts events directly to `${eventsUrl}v1/events` using the exact payload format and headers
 * the official Flagsmith Node SDK sends (`{ events: FlagsmithEvent[] }`, `X-Environment-Key`
 * header). This is the default sink: it cannot silently send events to Flagsmith Cloud
 * (flagsmith-nodejs-client#332) because the URL is always explicit.
 *
 * Like the official EventProcessor, identical exposures are deduplicated within a flush window,
 * batches that find the API unavailable are kept for the next flush, and the buffer is capped.
 */
export class HttpEventSink implements EventSink {
  private readonly eventsApi: string;
  private readonly environmentKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly logger: Logger;
  private readonly requestTimeoutMs: number;
  private readonly sender: BatchSender<WireEvent>;
  /** Set once the events API refuses the environment key; nothing is sent afterwards. */
  private unauthorised = false;

  constructor(opts: HttpEventSinkOptions) {
    this.eventsApi = joinUrl(opts.eventsUrl, "v1/events");
    this.environmentKey = opts.environmentKey;
    this.fetchImpl = opts.fetch ?? fetch;
    this.logger = opts.logger;
    this.requestTimeoutMs = opts.requestTimeoutMs ?? 10_000;
    this.sender = new BatchSender<WireEvent>({
      name: "flagsmith events",
      flushIntervalMs: opts.flushIntervalMs ?? 5_000,
      maxAttempts: opts.maxAttempts,
      backoffMs: opts.backoffMs,
      maxBuffer: opts.maxBuffer,
      maxBatchItems: opts.maxBatchItems,
      maxBatchBytes: opts.maxBatchBytes,
      dedupeKey: exposureKeyOf,
      send: (batch, signal) => this.post(batch, signal),
      logger: opts.logger,
    });
  }

  trackExposure(exposure: ExposureEvent): void {
    if (this.unauthorised) {
      return;
    }
    this.sender.push(exposureToWire(exposure));
  }

  trackMetric(event: MetricEvent): void {
    if (this.unauthorised) {
      return;
    }
    this.sender.push(metricToWire(event));
  }

  flush(): Promise<void> {
    return this.sender.flush();
  }

  /**
   * Stop the timer and post what remains, waiting at most `timeoutMs` (default 5 s). On timeout
   * the request in flight is aborted and the remaining events are dropped; close never blocks
   * longer than `timeoutMs`.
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
        `reins: flagsmith events: close() timed out after ${timeoutMs}ms; dropping buffered events`,
      );
    }
  }

  private async post(batch: WireEvent[], signal: AbortSignal): Promise<SendOutcome> {
    let response: Response;
    try {
      response = await this.fetchImpl(this.eventsApi, {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "X-Environment-Key": this.environmentKey,
          "Flagsmith-SDK-User-Agent": FLAGSMITH_SDK_USER_AGENT,
          "User-Agent": EVENTS_USER_AGENT,
        },
        body: JSON.stringify({ events: batch }),
        signal: linkSignals(AbortSignal.timeout(this.requestTimeoutMs), signal),
      });
    } catch (err) {
      // Network error or timeout: retryable, and the API counts as unavailable.
      return { status: "retry", unavailable: true, reason: `events POST failed: ${String(err)}` };
    }
    if (response.status >= 200 && response.status < 300) {
      return { status: "sent" };
    }
    if (response.status === 401 || response.status === 403) {
      this.unauthorised = true;
      this.logger.error(
        `reins: flagsmith events API refused the environment key with status ${response.status}; no longer sending events`,
      );
      return { status: "drop", reason: `environment key refused with status ${response.status}` };
    }
    if (RETRYABLE_STATUSES.has(response.status)) {
      return {
        status: "retry",
        unavailable: UNAVAILABLE_STATUSES.has(response.status),
        reason: `events POST returned status ${response.status}`,
      };
    }
    return {
      status: "drop",
      reason: `events API rejected the batch with status ${response.status}`,
    };
  }
}
