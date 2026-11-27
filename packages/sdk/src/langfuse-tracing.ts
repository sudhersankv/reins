import { randomBytes } from "node:crypto";
import { BatchSender, errMessage, linkSignals, type SendOutcome } from "./batch.js";
import { ReinsError } from "./errors.js";
import { langfuseAuthHeader, langfuseBaseUrl, type LangfuseConnection } from "./langfuse.js";
import { defaultLogger } from "./logger.js";
import { VERSION } from "./version.js";
import type { AIConfig, Logger, RunIO } from "./types.js";
import type { RunRecord } from "./wire.js";

const RETRYABLE_STATUSES = new Set([408, 429, 500, 502, 503, 504]);
const UNAVAILABLE_STATUSES = new Set([408, 429, 502, 503, 504]);
const DEFAULT_CLOSE_TIMEOUT_MS = 5_000;

export interface LangfuseTracingOptions extends LangfuseConnection {
  /** Deployment environment written to spans and scores. Default: the run's environment. */
  environment?: string;
  /** Forward raw LLM input/output texts. Default false (privacy). */
  captureIO?: boolean;
  fetch?: typeof fetch;
  logger?: Logger;
  flushIntervalMs?: number;
  maxAttempts?: number;
  maxBuffer?: number;
  backoffMs?: number;
  requestTimeoutMs?: number;
}

/** A TraceHook with lifecycle: enqueue per run, flush/close around shutdown. Never throws. */
export interface LangfuseTracing {
  (run: RunRecord, cfg: AIConfig, io?: RunIO): void;
  flush(): Promise<void>;
  close(timeoutMs?: number): Promise<void>;
}

/* ---------- minimal OTLP/HTTP JSON shapes (ExportTraceServiceRequest) ---------- */

type OtelValue =
  | { stringValue: string }
  | { intValue: string }
  | { arrayValue: { values: Array<{ stringValue: string }> } };

interface OtelAttribute {
  key: string;
  value: OtelValue;
}

interface OtelSpan {
  traceId: string;
  spanId: string;
  name: string;
  /** 1 = SPAN_KIND_INTERNAL. */
  kind: number;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  attributes: OtelAttribute[];
  status: { code: number; message?: string };
}

const strAttr = (key: string, value: string): OtelAttribute => ({
  key,
  value: { stringValue: value },
});
const intAttr = (key: string, value: number): OtelAttribute => ({
  key,
  value: { intValue: String(value) },
});
const strArrayAttr = (key: string, values: string[]): OtelAttribute => ({
  key,
  value: { arrayValue: { values: values.map((v) => ({ stringValue: v })) } },
});

const toText = (value: unknown): string =>
  typeof value === "string" ? value : JSON.stringify(value);

const nanos = (ms: number): string => (BigInt(Math.max(0, Math.round(ms))) * 1_000_000n).toString();

/** Attribute names follow https://langfuse.com/integrations/native/opentelemetry (property mapping). */
function buildSpan(run: RunRecord, cfg: AIConfig, io: RunIO | undefined, environment: string): OtelSpan {
  const endMs = Date.parse(run.ts);
  const end = Number.isNaN(endMs) ? Date.now() : endMs;
  const start = Math.max(0, end - run.latency_ms);

  const attributes: OtelAttribute[] = [
    strAttr("langfuse.observation.type", "generation"),
    strAttr("langfuse.observation.model.name", cfg.model),
    strAttr("langfuse.observation.model.parameters", JSON.stringify(cfg.params)),
    // Trace-level context (copied onto the span so v4 observations stay filterable).
    strAttr("langfuse.trace.name", run.feature),
    strAttr("langfuse.user.id", run.identity_hash), // pseudonymous, never the raw identity
    strAttr("langfuse.environment", environment),
    strArrayAttr("langfuse.trace.tags", [run.feature, `variant:${run.variant}`]),
    strAttr("langfuse.trace.metadata.reins_variant", run.variant),
    strAttr("langfuse.trace.metadata.reins_feature", run.feature),
    strAttr("langfuse.trace.metadata.flagsmith_identity_hash", run.identity_hash),
    strAttr("langfuse.trace.metadata.prompt_ref", cfg.prompt.ref),
    strAttr("langfuse.trace.metadata.source", cfg.source),
    // Observation-level mirrors.
    strAttr("langfuse.observation.metadata.reins_run_id", run.id),
    strAttr("langfuse.observation.metadata.reins_variant", run.variant),
    strAttr("langfuse.observation.metadata.reins_feature", run.feature),
    strAttr("langfuse.observation.metadata.prompt_ref", cfg.prompt.ref),
    strAttr("langfuse.observation.metadata.source", cfg.source),
  ];
  if (run.session_id !== null) {
    attributes.push(strAttr("langfuse.session.id", run.session_id));
  }
  if (run.input_tokens !== null || run.output_tokens !== null) {
    const usage: Record<string, number> = {};
    if (run.input_tokens !== null) {
      usage["input"] = run.input_tokens;
    }
    if (run.output_tokens !== null) {
      usage["output"] = run.output_tokens;
    }
    if (run.input_tokens !== null && run.output_tokens !== null) {
      usage["total"] = run.input_tokens + run.output_tokens;
    }
    attributes.push(strAttr("langfuse.observation.usage_details", JSON.stringify(usage)));
  }
  if (run.cost_usd !== null) {
    attributes.push(strAttr("langfuse.observation.cost_details", JSON.stringify({ total: run.cost_usd })));
  }
  if (cfg.prompt.langfuse) {
    // Link the generation to the Langfuse prompt version it used.
    attributes.push(strAttr("langfuse.observation.prompt.name", cfg.prompt.langfuse.name));
    attributes.push(intAttr("langfuse.observation.prompt.version", cfg.prompt.langfuse.version));
  }
  if (io?.input !== undefined) {
    attributes.push(strAttr("langfuse.observation.input", toText(io.input)));
  }
  if (io?.output !== undefined) {
    attributes.push(strAttr("langfuse.observation.output", toText(io.output)));
  }
  if (run.error) {
    attributes.push(strAttr("langfuse.observation.level", "ERROR"));
  }

  return {
    traceId: randomBytes(16).toString("hex"),
    spanId: randomBytes(8).toString("hex"),
    name: run.feature,
    kind: 1,
    startTimeUnixNano: nanos(start),
    endTimeUnixNano: nanos(end),
    attributes,
    status: run.error ? { code: 2, message: "error" } : { code: 1 },
  };
}

interface ScoreBody {
  id: string;
  traceId: string;
  name: string;
  value: number;
  dataType: "NUMERIC";
  source: "API";
  environment: string;
  metadata: Record<string, unknown>;
}

function buildScore(run: RunRecord, cfg: AIConfig, span: OtelSpan, environment: string): ScoreBody {
  return {
    id: `${run.id}-quality`,
    traceId: span.traceId,
    name: "quality",
    value: run.score as number,
    dataType: "NUMERIC",
    source: "API",
    environment,
    metadata: {
      reins_variant: run.variant,
      reins_feature: run.feature,
      reins_generation_id: span.spanId,
      prompt_ref: cfg.prompt.ref,
    },
  };
}

/**
 * Trace runs to Langfuse without the Langfuse SDK or an OTEL setup. Each run becomes one OTLP
 * span (observation type `generation`) posted to `{baseUrl}/api/public/otel/v1/traces` with
 * `x-langfuse-ingestion-version: 4`; a run with a `score` additionally posts a NUMERIC `quality`
 * score to `{baseUrl}/api/public/scores` (the body is an array of scores). The legacy
 * `/api/public/ingestion` API is not used for traces: it was sunset on Langfuse Cloud on
 * 2026-11-16 and is unavailable in the default `events_only` write mode. OTLP needs self-hosted
 * Langfuse v3.22.0 or newer.
 *
 * Buffering, caps, chunking, keep-on-unavailable and close timeouts come from BatchSender, same
 * as the Flagsmith event and collector sinks. Raw input/output texts are only attached when
 * `captureIO` is enabled.
 */
export function langfuseTracing(opts: LangfuseTracingOptions): LangfuseTracing {
  if (typeof opts.publicKey !== "string" || opts.publicKey.length === 0) {
    throw new ReinsError("langfuseTracing requires a Langfuse publicKey");
  }
  if (typeof opts.secretKey !== "string" || opts.secretKey.length === 0) {
    throw new ReinsError("langfuseTracing requires a Langfuse secretKey");
  }
  const base = langfuseBaseUrl(opts.baseUrl);
  const auth = langfuseAuthHeader(opts);
  const fetchImpl = opts.fetch ?? fetch;
  const logger = opts.logger ?? defaultLogger();
  const timeoutMs = opts.requestTimeoutMs ?? 10_000;
  let unauthorised = false;
  // Langfuse Cloud's current API takes an array of scores; self-hosted v3 (verified on 3.227.1)
  // takes one object per request. Start with the array and switch once on that exact 400.
  let scoreMode: "batch" | "single" = "batch";

  const senderOpts = {
    flushIntervalMs: opts.flushIntervalMs ?? 5_000,
    maxAttempts: opts.maxAttempts,
    maxBuffer: opts.maxBuffer,
    backoffMs: opts.backoffMs,
    logger,
  } as const;

  const spanSender = new BatchSender<OtelSpan>({
    ...senderOpts,
    name: "langfuse traces",
    send: (spans, signal) => postTraces(spans, signal),
  });
  const scoreSender = new BatchSender<ScoreBody>({
    ...senderOpts,
    name: "langfuse scores",
    send: (scores, signal) => postScores(scores, signal),
  });

  async function post(
    url: string,
    body: unknown,
    signal: AbortSignal,
    extraHeaders?: Record<string, string>,
    onClientError?: (status: number, text: string) => SendOutcome | undefined,
  ): Promise<SendOutcome> {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: auth,
          "User-Agent": `reins/${VERSION}`,
          ...extraHeaders,
        },
        body: JSON.stringify(body),
        signal: linkSignals(AbortSignal.timeout(timeoutMs), signal),
      });
    } catch (err) {
      return { status: "retry", unavailable: true, reason: `langfuse POST failed: ${errMessage(err)}` };
    }
    if (response.status === 207) {
      // Partial success: Langfuse says never retry a 207 batch, so log what was rejected.
      const detail = await response.text().catch(() => "");
      logger.warn(`reins: langfuse accepted the batch partially (207): ${detail.slice(0, 500)}`);
      return { status: "sent" };
    }
    if (response.status >= 200 && response.status < 300) {
      return { status: "sent" };
    }
    if (response.status === 401 || response.status === 403) {
      unauthorised = true;
      logger.error(
        `reins: langfuse refused the API keys with status ${response.status}; no longer sending traces`,
      );
      return { status: "drop", reason: `API keys refused with status ${response.status}` };
    }
    if (RETRYABLE_STATUSES.has(response.status)) {
      return {
        status: "retry",
        unavailable: UNAVAILABLE_STATUSES.has(response.status),
        reason: `langfuse POST returned status ${response.status}`,
      };
    }
    if (onClientError) {
      const text = await response.text().catch(() => "");
      const handled = onClientError(response.status, text);
      if (handled) {
        return handled;
      }
    }
    return { status: "drop", reason: `langfuse rejected the batch with status ${response.status}` };
  }

  async function postTraces(spans: OtelSpan[], signal: AbortSignal): Promise<SendOutcome> {
    const body = {
      resourceSpans: [
        {
          resource: {
            attributes: [strAttr("service.name", "reins"), strAttr("service.version", VERSION)],
          },
          scopeSpans: [{ scope: { name: "reins", version: VERSION }, spans }],
        },
      ],
    };
    return post(`${base}/api/public/otel/v1/traces`, body, signal, {
      "x-langfuse-ingestion-version": "4",
    });
  }

  async function postScores(scores: ScoreBody[], signal: AbortSignal): Promise<SendOutcome> {
    const url = `${base}/api/public/scores`;
    if (scoreMode === "batch") {
      let switched = false;
      const outcome = await post(url, scores, signal, undefined, (status, text) => {
        if (status === 400 && /expected object/i.test(text)) {
          switched = true;
          return { status: "sent" };
        }
        return undefined;
      });
      if (!switched) {
        return outcome;
      }
      scoreMode = "single";
      logger.info?.("reins: this Langfuse takes one score per request; switching score mode");
    }
    // Score ids are deterministic, so a resend after a partial failure overwrites, not duplicates.
    for (const score of scores) {
      const outcome = await post(url, score, signal);
      if (outcome.status !== "sent") {
        return outcome;
      }
    }
    return { status: "sent" };
  }

  const hook = ((run: RunRecord, cfg: AIConfig, io?: RunIO): void => {
    if (unauthorised) {
      return;
    }
    try {
      const environment = opts.environment ?? run.environment;
      // The captureIO flag is enforced here too, not just by the facade: raw texts are
      // only attached when explicitly opted in.
      const span = buildSpan(run, cfg, opts.captureIO === true ? io : undefined, environment);
      spanSender.push(span);
      if (run.score !== null) {
        scoreSender.push(buildScore(run, cfg, span, environment));
      }
    } catch (err) {
      logger.warn(`reins: failed to build a Langfuse trace: ${errMessage(err)}`);
    }
  }) as LangfuseTracing;

  hook.flush = async (): Promise<void> => {
    await Promise.all([spanSender.flush(), scoreSender.flush()]);
  };

  hook.close = async (timeoutMs: number = DEFAULT_CLOSE_TIMEOUT_MS): Promise<void> => {
    await Promise.all([boundedClose(spanSender), boundedClose(scoreSender)]);

    async function boundedClose<T>(sender: BatchSender<T>): Promise<void> {
      const closing = sender.close();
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
        sender.abort();
        logger.warn(`reins: langfuse close() timed out after ${timeoutMs}ms; dropping buffered items`);
      }
    }
  };

  return hook;
}
