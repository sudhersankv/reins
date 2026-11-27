import { Flag, Flagsmith } from "@flagsmith/nodejs";
import type { FlagsmithConfig } from "@flagsmith/nodejs";
import { errMessage } from "./batch.js";
import { HttpEventSink } from "./events.js";
import type {
  EventSink,
  ExposureEvent,
  FlagEvaluation,
  FlagSource,
  Logger,
  MetricEvent,
  TraitValue,
} from "./types.js";

const DEFAULT_API_URL = "https://edge.api.flagsmith.com/api/v1/";

/** The events API of Flagsmith Cloud (the official SDK's default events URL). */
export const DEFAULT_EVENTS_API_URL = "https://events.api.flagsmith.com/";

/**
 * The default FlagSource: wraps the official Flagsmith Node SDK (`@flagsmith/nodejs`).
 * Evaluation goes through `getIdentityFlags`; exposures are recorded explicitly at the point
 * of use (the pattern the Flagsmith docs recommend over `getExperimentFlag` when evaluation
 * and use are separate).
 */
export class FlagsmithFlagSource implements FlagSource {
  constructor(
    private readonly client: Flagsmith,
    private readonly events: EventSink,
    private readonly logger: Logger,
  ) {}

  async evaluate(
    feature: string,
    identity: string,
    traits?: Record<string, TraitValue>,
  ): Promise<FlagEvaluation> {
    const flags = await this.client.getIdentityFlags(identity, traits);
    const flag = flags.getFlag(feature);
    // `getFlag` returns a full Flag for known features, and a plain object or DefaultFlag
    // otherwise — only a real Flag carries variant and experiment metadata.
    const full = flag instanceof Flag ? flag : undefined;
    return {
      enabled: flag.enabled,
      value: flag.value,
      inExperiment: full?.experiment?.inExperiment === true,
      variantKey: full?.variant,
      experimentId: full?.experiment?.id,
    };
  }

  recordExposure(
    feature: string,
    identity: string,
    evaluation: FlagEvaluation,
    traits?: Record<string, TraitValue>,
  ): void {
    // Mirrors the official getExperimentFlag: exposures are only recorded for identities
    // enrolled in an experiment, attributed by multivariate option key.
    if (!evaluation.inExperiment || evaluation.variantKey === undefined) {
      return;
    }
    this.events.trackExposure({
      featureName: feature,
      identifier: identity,
      variantKey: evaluation.variantKey,
      experimentId: evaluation.experimentId,
      traits,
    });
  }

  async close(timeoutMs?: number): Promise<void> {
    try {
      await this.client.close(timeoutMs);
    } catch (err) {
      this.logger.warn(`reins: error while closing the Flagsmith client: ${errMessage(err)}`);
    }
  }
}

/**
 * An EventSink backed by the official SDK's event pipeline (`trackEvent`, `trackExposureEvent`,
 * `flushEvents`). The client must be constructed with `enableEvents: true` and
 * `eventProcessorConfig.eventsApiUrl` pinned to the self-hosted events URL — otherwise events
 * silently go to Flagsmith Cloud (flagsmith-nodejs-client#332).
 */
export class SdkEventSink implements EventSink {
  constructor(
    private readonly client: Flagsmith,
    private readonly logger: Logger,
  ) {}

  trackExposure(exposure: ExposureEvent): void {
    try {
      this.client.trackExposureEvent(exposure.featureName, {
        identifier: exposure.identifier,
        value: exposure.variantKey ?? null,
        traits: exposure.traits,
        metadata:
          exposure.experimentId !== undefined
            ? { experiment_id: exposure.experimentId }
            : undefined,
      });
    } catch (err) {
      this.logger.warn(`reins: failed to record an exposure: ${errMessage(err)}`);
    }
  }

  trackMetric(event: MetricEvent): void {
    try {
      this.client.trackEvent(event.name, {
        identifier: event.identifier,
        value: event.value ?? null,
        metadata: event.metadata,
      });
    } catch (err) {
      this.logger.warn(`reins: failed to track the "${event.name}" event: ${errMessage(err)}`);
    }
  }

  async flush(): Promise<void> {
    try {
      await this.client.flushEvents();
    } catch (err) {
      this.logger.warn(`reins: failed to flush Flagsmith events: ${errMessage(err)}`);
    }
  }

  async close(): Promise<void> {
    // The flag source closes the shared client; flushing once more is harmless.
    await this.flush();
  }
}

export interface FlagsmithBackendOptions {
  environmentKey: string;
  apiUrl?: string;
  eventsUrl?: string;
  fetch?: typeof fetch;
  eventsMode: "sdk" | "http";
  flushIntervalMs: number;
  maxAttempts: number;
  maxBuffer?: number;
  logger: Logger;
}

export interface FlagsmithBackend {
  flagSource: FlagSource;
  eventSink: EventSink;
  close(timeoutMs?: number): Promise<void>;
}

/**
 * Derive the events API base from a Flagsmith API URL by removing the trailing `v1/`, as
 * suggested in flagsmith-nodejs-client#332: "https://host/api/v1/" -> "https://host/api/".
 * Events then land on `{host}/api/v1/events`, the Flagsmith-database warehouse endpoint of the
 * same instance.
 */
export function deriveEventsUrl(apiUrl: string): string {
  let base = apiUrl.endsWith("/") ? apiUrl.slice(0, -1) : apiUrl;
  if (base.endsWith("/v1")) {
    base = base.slice(0, -"/v1".length);
  }
  return `${base}/`;
}

/**
 * Resolve the events API base. An explicit `eventsUrl` always wins. Otherwise: Flagsmith Cloud
 * (the default `apiUrl`) uses the official cloud events API, and a self-hosted `apiUrl` derives
 * its Flagsmith-database warehouse URL via {@link deriveEventsUrl}.
 */
export function resolveEventsUrl(apiUrl?: string, eventsUrl?: string): string {
  if (eventsUrl) {
    return eventsUrl;
  }
  const api = apiUrl ?? DEFAULT_API_URL;
  const normalized = api.endsWith("/") ? api : `${api}/`;
  if (normalized === DEFAULT_API_URL) {
    return DEFAULT_EVENTS_API_URL;
  }
  return deriveEventsUrl(api);
}

/** Adapt a console-style logger to the pino-style logger the Flagsmith SDK expects. */
function toSdkLogger(logger: Logger): FlagsmithConfig["logger"] {
  const format = (args: unknown[]): string =>
    args
      .map((arg) => {
        if (arg instanceof Error) {
          return arg.stack ?? arg.message;
        }
        if (typeof arg === "string") {
          return arg;
        }
        try {
          return JSON.stringify(arg);
        } catch {
          return String(arg);
        }
      })
      .join(" ");
  const adapter = {
    fatal: (...args: unknown[]) => logger.error(format(args)),
    error: (...args: unknown[]) => logger.error(format(args)),
    warn: (...args: unknown[]) => logger.warn(format(args)),
    info: (...args: unknown[]) => logger.info(format(args)),
    debug: (...args: unknown[]) => logger.debug(format(args)),
    trace: (...args: unknown[]) => logger.debug(format(args)),
  };
  return adapter as unknown as FlagsmithConfig["logger"];
}

/** Wire the official Flagsmith SDK into a FlagSource + EventSink pair sharing one client. */
export function createFlagsmithBackend(opts: FlagsmithBackendOptions): FlagsmithBackend {
  const apiUrl = opts.apiUrl ?? DEFAULT_API_URL;
  const eventsUrl = resolveEventsUrl(opts.apiUrl, opts.eventsUrl);
  const client = new Flagsmith({
    environmentKey: opts.environmentKey,
    apiUrl,
    enableEvents: opts.eventsMode === "sdk",
    eventProcessorConfig:
      opts.eventsMode === "sdk"
        ? { eventsApiUrl: eventsUrl, flushInterval: opts.flushIntervalMs }
        : undefined,
    fetch: opts.fetch,
    logger: toSdkLogger(opts.logger),
  });
  const eventSink: EventSink =
    opts.eventsMode === "sdk"
      ? new SdkEventSink(client, opts.logger)
      : new HttpEventSink({
          eventsUrl,
          environmentKey: opts.environmentKey,
          fetch: opts.fetch,
          logger: opts.logger,
          flushIntervalMs: opts.flushIntervalMs,
          maxAttempts: opts.maxAttempts,
          maxBuffer: opts.maxBuffer,
        });
  const flagSource = new FlagsmithFlagSource(client, eventSink, opts.logger);
  return {
    flagSource,
    eventSink,
    async close(timeoutMs?: number) {
      await flagSource.close?.(timeoutMs);
      await eventSink.close(timeoutMs);
    },
  };
}
