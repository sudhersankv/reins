import { createHash, randomUUID } from "node:crypto";
import { errMessage } from "./batch.js";
import { CollectorSink } from "./collector.js";
import { ReinsError } from "./errors.js";
import { NullEventSink } from "./events.js";
import { createFlagsmithBackend } from "./flagsmith.js";
import { langfuseTracing, type LangfuseTracing } from "./langfuse-tracing.js";
import { defaultLogger } from "./logger.js";
import { TtlLruCache } from "./lru.js";
import { gitPrompts, renderPrompt } from "./prompt.js";
import { parseAIConfigValue } from "./config-value.js";
import type {
  AIConfig,
  DefaultAIConfig,
  EventSink,
  FlagEvaluation,
  FlagSource,
  GetContext,
  Logger,
  Prompt,
  PromptStore,
  Reins,
  ReinsConfig,
  RunHandle,
  RunResult,
  TraceHook,
  TraitValue,
} from "./types.js";
import type { RunRecord } from "./wire.js";

/** Non-enumerated-by-JSON key carrying identity/experiment internals on every AIConfig. */
const INTERNAL = Symbol("reins.internal");

interface Internals {
  identity: string;
  sessionId?: string;
  traits?: Record<string, TraitValue>;
  experimentId?: number;
  /** Flagsmith multivariate option key, when reported. Collector records use it so the recorded
   *  variant matches the one exposures are attributed by. */
  variantKey?: string;
  /** Whether cfg.runId has already been consumed by a startRun() call. */
  runIdUsed: boolean;
}

interface SessionEntry {
  cfg: AIConfig;
  internals: Internals;
  /** Present when the config came from Flagsmith; used to record exposures at point of use. */
  evaluation?: FlagEvaluation;
}

interface Deps {
  flagSource: FlagSource;
  eventSink: EventSink;
  collector?: CollectorSink;
  tracing?: LangfuseTracing;
  promptStore: PromptStore;
  defaults: Record<string, DefaultAIConfig>;
  environment: string;
  sessionTtlMs: number;
  sessionCacheSize: number;
  strictRender: boolean;
  captureIO: boolean;
  logger: Logger;
  onRun?: TraceHook;
  closeBackend: (timeoutMs?: number) => Promise<void>;
}

function internalOf(cfg: AIConfig): Internals {
  const internals = (cfg as unknown as Record<symbol, Internals | undefined>)[INTERNAL];
  if (!internals) {
    throw new ReinsError(
      "This AIConfig was not created by reins — pass the object returned by reins.get()",
    );
  }
  return internals;
}

function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

const FEEDBACK_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]*$/;

class ReinsImpl implements Reins {
  private readonly sessions: TtlLruCache<string, SessionEntry> | undefined;
  private readonly warnedVariantMismatch = new Set<string>();
  private closed = false;

  constructor(private readonly deps: Deps) {
    this.sessions =
      deps.sessionTtlMs > 0
        ? new TtlLruCache<string, SessionEntry>(deps.sessionCacheSize, deps.sessionTtlMs)
        : undefined;
  }

  async get(key: string, ctx: GetContext): Promise<AIConfig> {
    if (typeof key !== "string" || key.length === 0) {
      throw new ReinsError("reins.get() requires a non-empty config key");
    }
    const def = this.deps.defaults[key];
    if (!def) {
      throw new ReinsError(`Unknown AI config key "${key}" and no default is configured`);
    }
    if (!ctx || typeof ctx.identity !== "string" || ctx.identity.length === 0) {
      throw new ReinsError("reins.get() requires ctx.identity");
    }

    const sessionKey =
      ctx.sessionId !== undefined ? JSON.stringify([key, ctx.identity, ctx.sessionId]) : undefined;
    if (sessionKey !== undefined && this.sessions) {
      const hit = this.sessions.get(sessionKey);
      if (hit) {
        // Point of use: a cached config in active use still records its exposure.
        this.recordExposure(hit);
        return hit.cfg;
      }
    }

    const entry = await this.resolve(key, def, ctx);
    if (sessionKey !== undefined && this.sessions) {
      this.sessions.set(sessionKey, entry);
    }
    this.recordExposure(entry);
    return entry.cfg;
  }

  private async resolve(
    key: string,
    def: DefaultAIConfig,
    ctx: GetContext,
  ): Promise<SessionEntry> {
    const feature = `ai_${key}`;
    let evaluation: FlagEvaluation | undefined;
    try {
      evaluation = await this.deps.flagSource.evaluate(feature, ctx.identity, ctx.traits);
    } catch (err) {
      this.deps.logger.warn(
        `reins: Flagsmith evaluation failed for "${feature}"; using code defaults: ${errMessage(err)}`,
      );
    }

    if (evaluation && evaluation.enabled) {
      const parsed = parseAIConfigValue(evaluation.value);
      if (parsed.ok) {
        this.warnOnVariantMismatch(feature, parsed.value.variant, evaluation.variantKey);
        try {
          const prompt = await this.deps.promptStore.get(parsed.value.prompt);
          return this.buildEntry(
            key,
            ctx,
            {
              source: "flagsmith",
              variant: parsed.value.variant,
              model: parsed.value.model,
              params: parsed.value.params ?? def.params ?? {},
              prompt,
              inExperiment: evaluation.inExperiment,
            },
            evaluation,
          );
        } catch (err) {
          this.deps.logger.warn(
            `reins: prompt "${parsed.value.prompt}" from "${feature}" could not be loaded; using code defaults: ${errMessage(err)}`,
          );
        }
      } else {
        this.deps.logger.warn(
          `reins: invalid AI config value on "${feature}"; using code defaults: ${parsed.error}`,
        );
      }
    }

    // Code defaults. A missing default prompt file is a programmer error and throws.
    const prompt = await this.deps.promptStore.get(def.prompt);
    return this.buildEntry(
      key,
      ctx,
      {
        source: "default",
        variant: "control",
        model: def.model,
        params: def.params ?? {},
        prompt,
        inExperiment: false,
      },
      undefined,
    );
  }

  /**
   * SPEC §3 requires the value's `variant` to equal the Flagsmith multivariate option key. Warn
   * once per feature+key+label when they differ — exposures are attributed by the option key,
   * so a mismatch silently mis-attributes experiment metrics.
   */
  private warnOnVariantMismatch(
    feature: string,
    labelVariant: string,
    optionKey: string | undefined,
  ): void {
    if (optionKey === undefined || optionKey === labelVariant) {
      return;
    }
    const warnKey = `${feature}:${optionKey}:${labelVariant}`;
    if (this.warnedVariantMismatch.has(warnKey)) {
      return;
    }
    this.warnedVariantMismatch.add(warnKey);
    this.deps.logger.warn(
      `reins: the variant label "${labelVariant}" in the value of "${feature}" does not match the Flagsmith option key "${optionKey}"; exposures and collector records use the option key`,
    );
  }

  private buildEntry(
    key: string,
    ctx: GetContext,
    resolved: {
      source: "flagsmith" | "default";
      variant: string;
      model: string;
      params: Record<string, unknown>;
      prompt: Prompt;
      inExperiment: boolean;
    },
    evaluation: FlagEvaluation | undefined,
  ): SessionEntry {
    const strict = this.deps.strictRender;
    const internals: Internals = {
      identity: ctx.identity,
      sessionId: ctx.sessionId,
      traits: ctx.traits,
      experimentId: evaluation?.experimentId,
      variantKey: evaluation?.variantKey,
      runIdUsed: false,
    };
    const cfg = {
      key,
      feature: `ai_${key}`,
      variant: resolved.variant,
      model: resolved.model,
      params: resolved.params,
      prompt: {
        ref: resolved.prompt.ref,
        text: resolved.prompt.text,
        ...(resolved.prompt.langfuse ? { langfuse: resolved.prompt.langfuse } : {}),
        render: (vars: Record<string, unknown>) =>
          renderPrompt(resolved.prompt.text, vars, { strict }),
      },
      source: resolved.source,
      inExperiment: resolved.inExperiment,
      runId: randomUUID(),
      startRun: () => this.startRun(cfg),
      [INTERNAL]: internals,
    } as AIConfig;
    return { cfg, internals, evaluation };
  }

  private recordExposure(entry: SessionEntry): void {
    // Exposures exist only for experiments, mirroring the official getExperimentFlag.
    if (!entry.evaluation || !entry.evaluation.inExperiment) {
      return;
    }
    try {
      this.deps.flagSource.recordExposure(
        entry.cfg.feature,
        entry.internals.identity,
        entry.evaluation,
        entry.internals.traits,
      );
    } catch (err) {
      this.deps.logger.warn(
        `reins: failed to record an exposure for "${entry.cfg.feature}": ${errMessage(err)}`,
      );
    }
  }

  private startRun(cfg: AIConfig): RunHandle {
    const internals = internalOf(cfg);
    const runId = internals.runIdUsed ? randomUUID() : cfg.runId;
    internals.runIdUsed = true;
    const start = performance.now();
    let ended = false;
    return {
      runId,
      end: async (result: RunResult = {}) => {
        if (ended) {
          this.deps.logger.warn(`reins: run ${runId} was already ended; ignoring`);
          return;
        }
        ended = true;
        try {
          const override = result.latencyMs;
          const latencyMs =
            typeof override === "number" && Number.isFinite(override) && override >= 0
              ? Math.round(override)
              : Math.max(0, Math.round(performance.now() - start));
          this.emitRunMetrics(cfg, internals, latencyMs, result);
          const record = this.buildRunRecord(cfg, internals, runId, latencyMs, result);
          this.deps.collector?.push(record);
          if (this.deps.onRun) {
            // Raw IO texts are forwarded to trace hooks only when captureIO is enabled.
            const io =
              this.deps.captureIO && (result.input !== undefined || result.output !== undefined)
                ? { input: result.input, output: result.output }
                : undefined;
            try {
              await this.deps.onRun(record, cfg, io);
            } catch (err) {
              this.deps.logger.warn(`reins: onRun hook failed: ${errMessage(err)}`);
            }
          }
        } catch (err) {
          this.deps.logger.warn(`reins: failed to record run ${runId}: ${errMessage(err)}`);
        }
      },
    };
  }

  /** Flagsmith Experimentation metric events, named `<feature>__<metric>` per SPEC §3. */
  private emitRunMetrics(
    cfg: AIConfig,
    internals: Internals,
    latencyMs: number,
    result: RunResult,
  ): void {
    const identifier = internals.identity;
    this.deps.eventSink.trackMetric({
      name: `${cfg.feature}__latency_ms`,
      identifier,
      value: latencyMs,
    });
    if (result.score !== undefined && result.score !== null) {
      this.deps.eventSink.trackMetric({
        name: `${cfg.feature}__quality`,
        identifier,
        value: result.score,
      });
    }
    if (result.costUsd !== undefined && result.costUsd !== null) {
      this.deps.eventSink.trackMetric({
        name: `${cfg.feature}__cost_usd`,
        identifier,
        value: result.costUsd,
      });
    }
    if (result.error === true) {
      // Occurrence metric: no value.
      this.deps.eventSink.trackMetric({
        name: `${cfg.feature}__error`,
        identifier,
        value: null,
      });
    }
  }

  private buildRunRecord(
    cfg: AIConfig,
    internals: Internals,
    runId: string,
    latencyMs: number,
    result: RunResult,
  ): RunRecord {
    return {
      id: runId,
      config_key: cfg.key,
      feature: cfg.feature,
      // The Flagsmith option key matches what exposures are attributed by; fall back to the
      // value's variant label when the SDK reported no key.
      variant: internals.variantKey ?? cfg.variant,
      environment: this.deps.environment,
      identity_hash: sha256Hex(internals.identity),
      session_id: internals.sessionId ?? null,
      latency_ms: latencyMs,
      input_tokens: result.inputTokens ?? null,
      output_tokens: result.outputTokens ?? null,
      cost_usd: result.costUsd ?? null,
      error: result.error === true,
      score: result.score ?? null,
      ts: new Date().toISOString(),
    };
  }

  async feedback(cfg: AIConfig, name: string, value: number): Promise<void> {
    const internals = internalOf(cfg);
    if (!FEEDBACK_NAME_PATTERN.test(name)) {
      throw new ReinsError(
        `Invalid feedback metric name "${name}": use letters, digits and underscores, starting with a letter`,
      );
    }
    if (typeof value !== "number" || Number.isNaN(value)) {
      throw new ReinsError("reins.feedback() requires a numeric value");
    }
    try {
      this.deps.eventSink.trackMetric({
        name: `${cfg.feature}__${name}`,
        identifier: internals.identity,
        value,
      });
    } catch (err) {
      this.deps.logger.warn(`reins: failed to record feedback "${name}": ${errMessage(err)}`);
    }
  }

  async flush(): Promise<void> {
    const warn = (what: string) => (err: unknown) =>
      this.deps.logger.warn(`reins: failed to flush ${what}: ${errMessage(err)}`);
    // Promise.resolve().then(...) so a custom sink throwing synchronously cannot escape.
    await Promise.all([
      Promise.resolve()
        .then(() => this.deps.eventSink.flush())
        .catch(warn("flagsmith events")),
      Promise.resolve()
        .then(() => this.deps.collector?.flush())
        .catch(warn("the collector")),
      Promise.resolve()
        .then(() => this.deps.tracing?.flush())
        .catch(warn("langfuse")),
      Promise.resolve()
        .then(() => this.deps.flagSource.flush?.())
        .catch(warn("the flag source")),
    ]);
  }

  async close(timeoutMs?: number): Promise<void> {
    if (this.closed) {
      return;
    }
    this.closed = true;
    try {
      await Promise.resolve().then(() => this.deps.closeBackend(timeoutMs));
    } catch (err) {
      this.deps.logger.warn(`reins: error while closing: ${errMessage(err)}`);
    }
    if (this.deps.collector) {
      try {
        await this.deps.collector.close(timeoutMs);
      } catch (err) {
        this.deps.logger.warn(`reins: error while closing the collector: ${errMessage(err)}`);
      }
    }
    if (this.deps.tracing) {
      try {
        await this.deps.tracing.close(timeoutMs);
      } catch (err) {
        this.deps.logger.warn(`reins: error while closing langfuse tracing: ${errMessage(err)}`);
      }
    }
    this.sessions?.clear();
  }
}

/**
 * Create the Reins facade. See SPEC §4 for the contract. Only programmer errors throw from
 * here: missing config, no defaults, or a Flagsmith config without an environment key.
 */
export function createReins(config: ReinsConfig): Reins {
  if (!config || typeof config !== "object") {
    throw new ReinsError("createReins(config) requires a config object");
  }
  const logger: Logger = config.logger ?? defaultLogger();
  const defaults = config.defaults;
  if (!defaults || typeof defaults !== "object" || Object.keys(defaults).length === 0) {
    throw new ReinsError("createReins requires at least one entry in `defaults`");
  }

  const flushIntervalMs = config.flushIntervalMs ?? 5_000;
  const maxAttempts = Math.max(1, config.maxRetries ?? 3);
  const maxBuffer = config.maxBuffer ?? 1_000;
  const eventsMode = config.events ?? "http";
  const environment = config.environment ?? "development";
  const sessionTtlMs = config.sessionTtlMs ?? 30 * 60_000;
  const strictRender = config.strictRender ?? process.env.NODE_ENV !== "production";
  const promptStore = config.prompts ?? gitPrompts({ dir: "./prompts" });

  // Langfuse tracing composes with any custom onRun hook; each hook is isolated so one
  // failing hook never blocks the others.
  const hooks: TraceHook[] = [];
  let tracing: LangfuseTracing | undefined;
  if (config.langfuse) {
    tracing = langfuseTracing({
      ...config.langfuse,
      environment,
      logger,
      flushIntervalMs,
      maxAttempts,
      maxBuffer,
    });
    hooks.push(tracing);
  }
  if (config.onRun) {
    hooks.push(config.onRun);
  }
  const onRun: TraceHook | undefined =
    hooks.length === 0
      ? undefined
      : async (run, cfg, io) => {
          for (const hook of hooks) {
            try {
              await hook(run, cfg, io);
            } catch (err) {
              logger.warn(`reins: onRun hook failed: ${errMessage(err)}`);
            }
          }
        };

  let flagSource: FlagSource;
  let eventSink: EventSink;
  let closeBackend: (timeoutMs?: number) => Promise<void>;

  if (config.flagSource) {
    flagSource = config.flagSource;
    eventSink = config.eventSink ?? new NullEventSink();
    closeBackend = async (timeoutMs?: number) => {
      await flagSource.close?.(timeoutMs);
      await eventSink.close(timeoutMs);
    };
  } else {
    if (!config.flagsmith || typeof config.flagsmith.environmentKey !== "string") {
      throw new ReinsError(
        "createReins requires `flagsmith.environmentKey` (or an injected `flagSource`)",
      );
    }
    const backend = createFlagsmithBackend({
      environmentKey: config.flagsmith.environmentKey,
      apiUrl: config.flagsmith.apiUrl,
      eventsUrl: config.flagsmith.eventsUrl,
      fetch: config.flagsmith.fetch,
      eventsMode,
      flushIntervalMs,
      maxAttempts,
      maxBuffer,
      logger,
    });
    flagSource = backend.flagSource;
    eventSink = backend.eventSink;
    closeBackend = backend.close;
  }

  const collector = config.collector
    ? new CollectorSink({
        url: config.collector.url,
        apiKey: config.collector.apiKey,
        fetch: config.collector.fetch,
        logger,
        flushIntervalMs,
        maxAttempts,
        maxBuffer,
      })
    : undefined;

  return new ReinsImpl({
    flagSource,
    eventSink,
    collector,
    tracing,
    promptStore,
    defaults,
    environment,
    sessionTtlMs,
    sessionCacheSize: config.sessionCacheSize ?? 10_000,
    strictRender,
    captureIO: config.langfuse?.captureIO === true,
    logger,
    onRun,
    closeBackend,
  });
}
