import { describe, expect, it } from "vitest";
import { langfuseTracing } from "../src/index.js";
import type { AIConfig, RunIO } from "../src/index.js";
import type { RunRecord } from "../src/wire.js";
import { createLogger, recordingFetch, type RecordedCall } from "./helpers.js";

/* ---------- fixtures ---------- */

function makeCfg(overrides: Partial<AIConfig> = {}): AIConfig {
  return {
    key: "support_bot",
    feature: "ai_support_bot",
    variant: "candidate",
    model: "openai/gpt-5",
    params: { temperature: 0.7 },
    prompt: {
      ref: "support_bot@3",
      text: "You are helpful.",
      langfuse: { name: "support_bot", version: 3 },
      render: () => "rendered",
    },
    source: "flagsmith",
    inExperiment: true,
    runId: "run-fixture",
    startRun: () => {
      throw new Error("not used");
    },
    ...overrides,
  };
}

function makeRecord(overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    id: "run-1",
    config_key: "support_bot",
    feature: "ai_support_bot",
    variant: "candidate",
    environment: "development",
    identity_hash: "a".repeat(64),
    session_id: "conv_9",
    latency_ms: 120,
    input_tokens: 812,
    output_tokens: 140,
    cost_usd: 0.0004,
    error: false,
    score: null,
    ts: "2026-11-27T10:00:00.120Z",
    ...overrides,
  };
}

/* ---------- OTLP payload helpers ---------- */

interface OtelAttr {
  key: string;
  value:
    | { stringValue: string }
    | { intValue: string }
    | { arrayValue: { values: Array<{ stringValue: string }> } };
}
interface OtelSpanLike {
  traceId: string;
  spanId: string;
  name: string;
  kind: number;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  attributes: OtelAttr[];
  status: { code: number; message?: string };
}

function attrMap(span: OtelSpanLike): Record<string, unknown> {
  const map: Record<string, unknown> = {};
  for (const attr of span.attributes) {
    const value = attr.value;
    if ("stringValue" in value) {
      map[attr.key] = value.stringValue;
    } else if ("intValue" in value) {
      map[attr.key] = Number(value.intValue);
    } else {
      map[attr.key] = value.arrayValue.values.map((v) => v.stringValue);
    }
  }
  return map;
}

function spansOf(body: unknown): OtelSpanLike[] {
  const resourceSpans = (body as { resourceSpans: Array<{ scopeSpans: Array<{ spans: OtelSpanLike[] }> }> })
    .resourceSpans;
  return resourceSpans.flatMap((rs) => rs.scopeSpans.flatMap((ss) => ss.spans));
}

function makeTracing(
  handler: Parameters<typeof recordingFetch>[0],
  opts: { environment?: string; captureIO?: boolean } = {},
) {
  const { logger, messages } = createLogger();
  const { calls, fetch } = recordingFetch(handler);
  const tracing = langfuseTracing({
    baseUrl: "https://lf.test",
    publicKey: "pk-lf",
    secretKey: "sk-lf",
    environment: opts.environment,
    captureIO: opts.captureIO,
    fetch,
    logger,
    flushIntervalMs: 0,
    maxAttempts: 1,
    backoffMs: 1,
  });
  return { tracing, calls, messages };
}

const ok = () => ({ status: 200, body: {} });

const otelCalls = (calls: RecordedCall[]) =>
  calls.filter((c) => c.url === "https://lf.test/api/public/otel/v1/traces");
const scoreCalls = (calls: RecordedCall[]) =>
  calls.filter((c) => c.url === "https://lf.test/api/public/scores");

/* ---------- tests ---------- */

describe("langfuseTracing", () => {
  it("posts one OTLP generation span per run with the documented attribute names", async () => {
    const { tracing, calls } = makeTracing(ok, { environment: "test" });

    tracing(makeRecord(), makeCfg());
    await tracing.flush();

    const traces = otelCalls(calls);
    expect(traces).toHaveLength(1);
    const call = traces[0]!;
    expect(call.method).toBe("POST");
    expect(call.headers["authorization"]).toBe(
      `Basic ${Buffer.from("pk-lf:sk-lf").toString("base64")}`,
    );
    expect(call.headers["x-langfuse-ingestion-version"]).toBe("4");
    expect(call.headers["content-type"]).toBe("application/json");

    const spans = spansOf(call.body);
    expect(spans).toHaveLength(1);
    const span = spans[0]!;
    expect(span.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(span.spanId).toMatch(/^[0-9a-f]{16}$/);
    expect(span.name).toBe("ai_support_bot");
    expect(span.kind).toBe(1);
    expect(BigInt(span.endTimeUnixNano) - BigInt(span.startTimeUnixNano)).toBe(
      BigInt(120) * 1_000_000n,
    );
    expect(span.status.code).toBe(1);

    const attrs = attrMap(span);
    expect(attrs["langfuse.observation.type"]).toBe("generation");
    expect(attrs["langfuse.trace.name"]).toBe("ai_support_bot");
    expect(attrs["langfuse.user.id"]).toBe("a".repeat(64));
    expect(attrs["langfuse.session.id"]).toBe("conv_9");
    expect(attrs["langfuse.environment"]).toBe("test");
    expect(attrs["langfuse.trace.tags"]).toEqual(["ai_support_bot", "variant:candidate"]);
    expect(attrs["langfuse.trace.metadata.reins_variant"]).toBe("candidate");
    expect(attrs["langfuse.trace.metadata.reins_feature"]).toBe("ai_support_bot");
    expect(attrs["langfuse.trace.metadata.flagsmith_identity_hash"]).toBe("a".repeat(64));
    expect(attrs["langfuse.trace.metadata.prompt_ref"]).toBe("support_bot@3");
    expect(attrs["langfuse.trace.metadata.source"]).toBe("flagsmith");
    expect(attrs["langfuse.observation.model.name"]).toBe("openai/gpt-5");
    expect(JSON.parse(attrs["langfuse.observation.model.parameters"] as string)).toEqual({
      temperature: 0.7,
    });
    expect(JSON.parse(attrs["langfuse.observation.usage_details"] as string)).toEqual({
      input: 812,
      output: 140,
      total: 952,
    });
    expect(JSON.parse(attrs["langfuse.observation.cost_details"] as string)).toEqual({
      total: 0.0004,
    });
    // Prompt link: the generation references the Langfuse prompt version.
    expect(attrs["langfuse.observation.prompt.name"]).toBe("support_bot");
    expect(attrs["langfuse.observation.prompt.version"]).toBe(3);
    // Privacy: no IO captured by default.
    expect(attrs["langfuse.observation.input"]).toBeUndefined();
    expect(attrs["langfuse.observation.output"]).toBeUndefined();
  });

  it("does not send input/output unless captureIO is enabled", async () => {
    const io: RunIO = { input: "secret question", output: "secret answer" };

    const off = makeTracing(ok);
    off.tracing(makeRecord(), makeCfg(), io);
    await off.tracing.flush();
    const offAttrs = attrMap(spansOf(otelCalls(off.calls)[0]!.body)[0]!);
    expect(offAttrs["langfuse.observation.input"]).toBeUndefined();
    expect(offAttrs["langfuse.observation.output"]).toBeUndefined();

    const on = makeTracing(ok, { captureIO: true });
    on.tracing(makeRecord(), makeCfg(), io);
    await on.tracing.flush();
    const onAttrs = attrMap(spansOf(otelCalls(on.calls)[0]!.body)[0]!);
    expect(onAttrs["langfuse.observation.input"]).toBe("secret question");
    expect(onAttrs["langfuse.observation.output"]).toBe("secret answer");
  });

  it("sends a quality score only when the run has one, linked to the trace", async () => {
    const { tracing, calls } = makeTracing(ok, { environment: "test" });

    tracing(makeRecord({ score: 0.86 }), makeCfg());
    tracing(makeRecord({ id: "run-2", score: null }), makeCfg());
    await tracing.flush();

    const scores = scoreCalls(calls);
    expect(scores).toHaveLength(1);
    // CreateScoresRequest is an array (Langfuse openapi.yml); only the scored run is in it.
    const batch = scores[0]!.body as Array<{
      id: string;
      traceId: string;
      name: string;
      value: number;
      dataType: string;
      source: string;
      environment: string;
      metadata: Record<string, unknown>;
    }>;
    expect(Array.isArray(batch)).toBe(true);
    expect(batch).toHaveLength(1);
    const body = batch[0]!;
    expect(body.id).toBe("run-1-quality");
    expect(body.name).toBe("quality");
    expect(body.value).toBe(0.86);
    expect(body.dataType).toBe("NUMERIC");
    expect(body.source).toBe("API");
    expect(body.environment).toBe("test");
    const span = spansOf(otelCalls(calls)[0]!.body)[0]!;
    expect(body.traceId).toBe(span.traceId);
    expect(body.metadata["reins_generation_id"]).toBe(span.spanId);
    expect(body.metadata["reins_variant"]).toBe("candidate");
    expect(body.metadata["prompt_ref"]).toBe("support_bot@3");
  });

  it("switches to one score per request when Langfuse rejects the array (self-hosted v3)", async () => {
    const { tracing, calls } = makeTracing((call) => {
      if (call.url.endsWith("/api/public/scores") && Array.isArray(call.body)) {
        return {
          status: 400,
          body: { message: "Invalid request data", error: [{ expected: "object", message: "Invalid input: expected object, received array" }] },
        };
      }
      return ok();
    });

    tracing(makeRecord({ id: "run-1", score: 0.9 }), makeCfg());
    tracing(makeRecord({ id: "run-2", score: 0.4 }), makeCfg());
    await tracing.flush();
    tracing(makeRecord({ id: "run-3", score: 0.7 }), makeCfg());
    await tracing.flush();

    const bodies = scoreCalls(calls).map((c) => c.body);
    expect(Array.isArray(bodies[0])).toBe(true); // first attempt: array
    const singles = bodies.slice(1) as Array<{ id: string }>;
    expect(singles.every((b) => !Array.isArray(b))).toBe(true); // then single objects, and it stays switched
    expect(singles.map((b) => b.id)).toEqual(["run-1-quality", "run-2-quality", "run-3-quality"]);
  });

  it("marks failed runs as ERROR and omits the session attribute without a session", async () => {
    const { tracing, calls } = makeTracing(ok);

    tracing(makeRecord({ error: true, session_id: null }), makeCfg());
    await tracing.flush();

    const span = spansOf(otelCalls(calls)[0]!.body)[0]!;
    expect(span.status.code).toBe(2);
    const attrs = attrMap(span);
    expect(attrs["langfuse.observation.level"]).toBe("ERROR");
    expect(attrs["langfuse.session.id"]).toBeUndefined();
  });

  it("omits the prompt link when the prompt did not come from Langfuse", async () => {
    const { tracing, calls } = makeTracing(ok);
    const cfg = makeCfg();
    cfg.prompt = { ref: "support_bot@1", text: "git prompt", render: () => "x" };

    tracing(makeRecord(), cfg);
    await tracing.flush();

    const attrs = attrMap(spansOf(otelCalls(calls)[0]!.body)[0]!);
    expect(attrs["langfuse.observation.prompt.name"]).toBeUndefined();
    expect(attrs["langfuse.observation.prompt.version"]).toBeUndefined();
  });

  it("latches after the keys are refused (401/403)", async () => {
    const { tracing, calls, messages } = makeTracing(() => ({ status: 401, body: {} }));

    tracing(makeRecord(), makeCfg());
    await tracing.flush();
    tracing(makeRecord({ id: "run-2" }), makeCfg());
    await tracing.flush();

    expect(otelCalls(calls)).toHaveLength(1);
    expect(messages.error.filter((m) => m.includes("refused the API keys"))).toHaveLength(1);
  });

  it("keeps batches on 503 and resends with the next flush", async () => {
    let down = true;
    const { tracing, calls, messages } = makeTracing(() => (down ? { status: 503 } : ok()));

    tracing(makeRecord(), makeCfg());
    await tracing.flush();
    expect(messages.warn.some((m) => m.includes("keeping 1 item(s)"))).toBe(true);

    down = false;
    tracing(makeRecord({ id: "run-2" }), makeCfg());
    await tracing.flush();

    const traces = otelCalls(calls);
    expect(traces).toHaveLength(2); // the failed attempt + the successful resend
    const resent = spansOf(traces[1]!.body);
    expect(resent).toHaveLength(2); // kept span + new span in one batch
  });
});
