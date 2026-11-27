import type { RunRecord } from "./wire.js";

/** Minimal logger shape. `console` satisfies it. */
export interface Logger {
  debug(message: string, ...args: unknown[]): void;
  info(message: string, ...args: unknown[]): void;
  warn(message: string, ...args: unknown[]): void;
  error(message: string, ...args: unknown[]): void;
}

/** Trait values accepted by Flagsmith identity evaluation. */
export type TraitValue = string | number | boolean | null;

/** Where prompt text lives. Implementations: `gitPrompts` (built-in), Langfuse (later). */
export interface PromptStore {
  /** Resolve a prompt ref (`name@version`) to its text. Throws when the ref cannot be resolved. */
  get(ref: string): Promise<Prompt>;
}

export interface Prompt {
  ref: string;
  text: string;
  /** Set when the prompt was resolved from Langfuse: lets tracing link generations to the
   *  Langfuse prompt version (`langfuse.observation.prompt.name` / `.version`). */
  langfuse?: { name: string; version: number };
}

/** A prompt resolved for an AI config, with templating bound to the SDK's strictRender setting. */
export interface AIPrompt extends Prompt {
  /**
   * Replace `{{variable}}` placeholders. Missing variables throw when strict rendering is on
   * (default outside production) and render as empty strings otherwise.
   */
  render(vars: Record<string, unknown>): string;
}

/** Code defaults for one AI config key, used when the flag is disabled, invalid or unreachable. */
export interface DefaultAIConfig {
  model: string;
  /** Prompt ref, e.g. "support_bot@1". The prompt file must exist in the prompt store. */
  prompt: string;
  params?: Record<string, unknown>;
}

/** The result of evaluating one Flagsmith feature for an identity. */
export interface FlagEvaluation {
  enabled: boolean;
  /** Raw feature value: expected to be a JSON string (or object) matching AIConfigValue v1. */
  value: unknown;
  /** True when the identity is enrolled in a running experiment on this feature. */
  inExperiment: boolean;
  /** Multivariate option key the identity was bucketed into, when reported by Flagsmith. */
  variantKey?: string;
  /** Flagsmith experiment id, when enrolled. */
  experimentId?: number;
}

/**
 * Source of flag evaluations. The default implementation wraps the official Flagsmith Node SDK;
 * tests and alternative backends can inject another one via `ReinsConfig.flagSource`.
 */
export interface FlagSource {
  evaluate(
    feature: string,
    identity: string,
    traits?: Record<string, TraitValue>,
  ): Promise<FlagEvaluation>;
  /**
   * Record an experiment exposure at the point of use. Implementations must not throw and should
   * no-op when `evaluation.inExperiment` is false or no variant key is known.
   */
  recordExposure(
    feature: string,
    identity: string,
    evaluation: FlagEvaluation,
    traits?: Record<string, TraitValue>,
  ): void;
  flush?(): Promise<void>;
  close?(timeoutMs?: number): Promise<void>;
}

/** An experiment exposure event (`$flag_exposure`) for the Flagsmith events API. */
export interface ExposureEvent {
  featureName: string;
  identifier: string;
  variantKey?: string;
  experimentId?: number;
  traits?: Record<string, TraitValue>;
}

/** A named metric event for the Flagsmith events API, e.g. `ai_support_bot__quality`. */
export interface MetricEvent {
  name: string;
  identifier: string;
  /** Numeric metric value; null for occurrence-only events. Stringified on the wire. */
  value?: number | null;
  metadata?: Record<string, unknown>;
}

/**
 * Destination for Flagsmith Experimentation events (exposures and metrics). Buffered;
 * implementations never throw.
 */
export interface EventSink {
  trackExposure(exposure: ExposureEvent): void;
  trackMetric(event: MetricEvent): void;
  flush(): Promise<void>;
  close(timeoutMs?: number): Promise<void>;
}

/** Raw LLM input/output texts, forwarded to trace hooks only when `captureIO` is enabled. */
export interface RunIO {
  input?: unknown;
  output?: unknown;
}

/** Called once per completed run, after the run record is built. Errors are logged and swallowed. */
export type TraceHook = (run: RunRecord, cfg: AIConfig, io?: RunIO) => void | Promise<void>;

export interface ReinsConfig {
  /**
   * Flagsmith connection. Required unless `flagSource` is injected.
   * `apiUrl` defaults to the Flagsmith cloud edge API; set it to your self-hosted instance.
   * `eventsUrl` defaults to `apiUrl` with the trailing `v1/` removed (the Flagsmith-database
   * event warehouse on a self-hosted instance).
   */
  flagsmith?: {
    environmentKey: string;
    apiUrl?: string;
    eventsUrl?: string;
    /** Custom fetch implementation (used for flags and, in "http" events mode, for events). */
    fetch?: typeof fetch;
  };
  /** Prompt store. Defaults to `gitPrompts({ dir: "./prompts" })`. */
  prompts?: PromptStore;
  /** Code defaults per AI config key. At least one entry is required. */
  defaults: Record<string, DefaultAIConfig>;
  /** Reins collector. When omitted, runs are not reported to a collector. */
  collector?: {
    url: string;
    apiKey?: string;
    fetch?: typeof fetch;
  };
  /**
   * Langfuse tracing. When set, every completed run produces a Langfuse trace + generation
   * (via the OTLP endpoint), plus a `quality` score when the run has one. `baseUrl` points at
   * Langfuse Cloud (EU default) or a self-hosted instance. `captureIO` also lets
   * `run.end({ input, output })` forward raw texts to trace hooks — OFF by default (privacy).
   */
  langfuse?: {
    publicKey: string;
    secretKey: string;
    baseUrl?: string;
    captureIO?: boolean;
    fetch?: typeof fetch;
  };
  /** Optional hook called with every completed run record (e.g. to tag Langfuse traces). */
  onRun?: TraceHook;
  /**
   * How Flagsmith events are sent: "http" posts directly to `${eventsUrl}v1/events` (default,
   * immune to flagsmith-nodejs-client#332); "sdk" uses the official SDK's event pipeline with
   * `eventsApiUrl` pinned to `eventsUrl`.
   */
  events?: "sdk" | "http";
  /** Deployment environment name written to collector records. Default "development". */
  environment?: string;
  /** Sticky-session cache TTL (sliding). Default 30 min. 0 disables session caching. */
  sessionTtlMs?: number;
  /** Max sticky-session cache entries (LRU). Default 10 000. */
  sessionCacheSize?: number;
  /** Buffer flush interval for events and collector records. Default 5 000 ms. */
  flushIntervalMs?: number;
  /** Attempts per batch before it is kept (service unavailable) or dropped. Default 3. */
  maxRetries?: number;
  /**
   * Maximum buffered items per sink (events and collector). Past this, the oldest item is
   * dropped with a rate-limited warning. Default 1 000, mirroring the official Flagsmith SDK.
   */
  maxBuffer?: number;
  /**
   * Prompt render behaviour for missing variables. Default: strict (throw) unless
   * NODE_ENV === "production".
   */
  strictRender?: boolean;
  logger?: Logger;
  /** Advanced: inject a custom flag source (tests, alternative backends). */
  flagSource?: FlagSource;
  /** Advanced: inject a custom event sink (tests). Defaults to a no-op when `flagSource` is set. */
  eventSink?: EventSink;
}

export interface GetContext {
  /** Identity used for flag evaluation, exposure recording and metric attribution. */
  identity: string;
  /** Conversation id. When set, the resolved config is cached for `sessionTtlMs` (sticky). */
  sessionId?: string;
  traits?: Record<string, TraitValue>;
}

/** A resolved AI config, ready to call an LLM with. See SPEC §4. */
export interface AIConfig {
  /** AI config key, e.g. "support_bot". */
  key: string;
  /** Flagsmith feature name, e.g. "ai_support_bot". */
  feature: string;
  /** Variant label from the flag value, or "control" when `source` is "default". */
  variant: string;
  model: string;
  params: Record<string, unknown>;
  prompt: AIPrompt;
  /** "flagsmith" when the flag produced this config, "default" when code defaults did. */
  source: "flagsmith" | "default";
  inExperiment: boolean;
  /** Id of the first run started from this config. Later runs on the same config get fresh ids. */
  runId: string;
  /** Start a run (latency timer). End it with `run.end({...})`. */
  startRun(): RunHandle;
}

export interface RunHandle {
  readonly runId: string;
  /** Record the run outcome. Buffered; resolves immediately; never throws. */
  end(result?: RunResult): Promise<void>;
}

export interface RunResult {
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
  error?: boolean;
  /** Quality score 0..1. */
  score?: number;
  /**
   * Measured LLM latency in ms. Overrides the `startRun()` → `end()` timer, so work done after
   * the LLM call (for example an LLM judge) does not count towards the latency guardrail.
   */
  latencyMs?: number;
  /** Raw LLM input (text or messages). Forwarded to trace hooks only when `captureIO` is on. */
  input?: unknown;
  /** Raw LLM output text. Forwarded to trace hooks only when `captureIO` is on. */
  output?: unknown;
}

export interface Reins {
  get(key: string, ctx: GetContext): Promise<AIConfig>;
  feedback(cfg: AIConfig, name: string, value: number): Promise<void>;
  flush(): Promise<void>;
  close(timeoutMs?: number): Promise<void>;
}
