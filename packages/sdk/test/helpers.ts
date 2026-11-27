import { fileURLToPath } from "node:url";
import { vi } from "vitest";
import type {
  EventSink,
  ExposureEvent,
  FlagEvaluation,
  FlagSource,
  Logger,
  MetricEvent,
  TraitValue,
} from "../src/index.js";

/** Absolute path to the fixture prompt store (works on Windows and POSIX). */
export const FIXTURE_PROMPTS = fileURLToPath(new URL("./fixtures/prompts/", import.meta.url));

export const DEFAULTS = {
  support_bot: {
    model: "anthropic/claude-haiku-4-5",
    prompt: "support_bot@1",
    params: { temperature: 0.3 },
  },
} as const;

/** A valid AIConfigValue v1 JSON string for flag values. */
export function flagValue(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    reins: 1,
    variant: "candidate",
    model: "openai/gpt-5",
    prompt: "support_bot@2",
    params: { temperature: 0.7 },
    ...overrides,
  });
}

export function createLogger(): { logger: Logger; messages: Record<"debug" | "info" | "warn" | "error", string[]> } {
  const messages = { debug: [] as string[], info: [] as string[], warn: [] as string[], error: [] as string[] };
  const logger: Logger = {
    debug: (m, ...a) => messages.debug.push([m, ...a].map(String).join(" ")),
    info: (m, ...a) => messages.info.push([m, ...a].map(String).join(" ")),
    warn: (m, ...a) => messages.warn.push([m, ...a].map(String).join(" ")),
    error: (m, ...a) => messages.error.push([m, ...a].map(String).join(" ")),
  };
  return { logger, messages };
}

type EvaluateHandler = (
  feature: string,
  identity: string,
) => FlagEvaluation | Promise<FlagEvaluation>;

/** Programmable FlagSource fake with call recording. */
export class FakeFlagSource implements FlagSource {
  evaluations: Array<{
    feature: string;
    identity: string;
    traits?: Record<string, TraitValue>;
  }> = [];
  exposures: Array<{
    feature: string;
    identity: string;
    evaluation: FlagEvaluation;
  }> = [];
  flushed = 0;
  closed = false;
  handler: EvaluateHandler = () => ({ enabled: false, value: undefined, inExperiment: false });

  async evaluate(
    feature: string,
    identity: string,
    traits?: Record<string, TraitValue>,
  ): Promise<FlagEvaluation> {
    this.evaluations.push({ feature, identity, traits });
    return this.handler(feature, identity);
  }

  recordExposure(
    feature: string,
    identity: string,
    evaluation: FlagEvaluation,
  ): void {
    this.exposures.push({ feature, identity, evaluation });
  }

  async flush(): Promise<void> {
    this.flushed++;
  }

  async close(): Promise<void> {
    this.closed = true;
  }
}

/** EventSink fake capturing every event. */
export class FakeEventSink implements EventSink {
  exposures: ExposureEvent[] = [];
  metrics: MetricEvent[] = [];
  flushed = 0;
  closed = false;

  trackExposure(exposure: ExposureEvent): void {
    this.exposures.push(exposure);
  }

  trackMetric(event: MetricEvent): void {
    this.metrics.push(event);
  }

  async flush(): Promise<void> {
    this.flushed++;
  }

  async close(): Promise<void> {
    this.closed = true;
  }
}

export interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

export type FetchHandler = (
  call: RecordedCall,
  index: number,
) => Response | { status: number; body?: unknown } | Promise<Response | { status: number; body?: unknown }>;

/** A fetch fake that records calls and delegates responses to a handler. */
export function recordingFetch(handler: FetchHandler): {
  calls: RecordedCall[];
  fetch: typeof globalThis.fetch;
} {
  const calls: RecordedCall[] = [];
  const fetchImpl = async (input: unknown, init?: RequestInit): Promise<Response> => {
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries((init?.headers ?? {}) as Record<string, string>)) {
      headers[k.toLowerCase()] = String(v);
    }
    const call: RecordedCall = {
      url: String(input),
      method: init?.method ?? "GET",
      headers,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : init?.body,
    };
    calls.push(call);
    const res = await handler(call, calls.length - 1);
    if (res instanceof Response) {
      return res;
    }
    return new Response(JSON.stringify(res.body ?? {}), {
      status: res.status,
      headers: { "content-type": "application/json" },
    });
  };
  return { calls, fetch: fetchImpl as unknown as typeof globalThis.fetch };
}

/**
 * Spy on setInterval and capture every timer created, so tests can assert `hasRef() === false`.
 * Call `restore()` in a finally block.
 */
export function captureIntervals(): { timers: NodeJS.Timeout[]; restore: () => void } {
  const timers: NodeJS.Timeout[] = [];
  const original = global.setInterval;
  const spy = vi.spyOn(global, "setInterval").mockImplementation(((
    handler: TimerHandler,
    timeout?: number,
  ) => {
    const timer = original(handler, timeout) as unknown as NodeJS.Timeout;
    timers.push(timer);
    return timer;
  }) as unknown as typeof setInterval);
  return { timers, restore: () => spy.mockRestore() };
}
