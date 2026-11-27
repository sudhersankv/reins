import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createReins, gitPrompts } from "../src/index.js";
import type { RunRecord } from "../src/wire.js";
import {
  DEFAULTS,
  FakeEventSink,
  FakeFlagSource,
  FIXTURE_PROMPTS,
  createLogger,
  flagValue,
  recordingFetch,
} from "./helpers.js";

const sha256Hex = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

function setup(opts: { collector?: boolean; onRun?: (record: RunRecord) => void } = {}) {
  const flagSource = new FakeFlagSource();
  flagSource.handler = () => ({
    enabled: true,
    value: flagValue(),
    inExperiment: true,
    variantKey: "candidate",
    experimentId: 7,
  });
  const eventSink = new FakeEventSink();
  const { logger, messages } = createLogger();
  const collectorFetch = recordingFetch(() => ({ status: 200, body: { stored: 1 } }));
  const reins = createReins({
    flagSource,
    eventSink,
    prompts: gitPrompts({ dir: FIXTURE_PROMPTS }),
    defaults: { ...DEFAULTS },
    collector: opts.collector === false ? undefined : { url: "https://control.test", apiKey: "k", fetch: collectorFetch.fetch },
    onRun: opts.onRun,
    logger,
  });
  return { reins, flagSource, eventSink, messages, collectorFetch };
}

async function getCfg(reins: ReturnType<typeof setup>["reins"]) {
  return reins.get("support_bot", { identity: "user_42", sessionId: "conv_9" });
}

describe("run.end()", () => {
  it("emits exactly the conventional event names with values", async () => {
    const { reins, eventSink } = setup();
    const cfg = await getCfg(reins);

    const run = cfg.startRun();
    await run.end({ inputTokens: 812, outputTokens: 140, costUsd: 0.0004, error: true, score: 0.86 });

    const names = eventSink.metrics.map((m) => m.name).sort();
    expect(names).toEqual(
      [
        "ai_support_bot__cost_usd",
        "ai_support_bot__error",
        "ai_support_bot__latency_ms",
        "ai_support_bot__quality",
      ].sort(),
    );
    const byName = Object.fromEntries(eventSink.metrics.map((m) => [m.name, m]));
    expect(byName["ai_support_bot__quality"]!.value).toBe(0.86);
    expect(byName["ai_support_bot__cost_usd"]!.value).toBe(0.0004);
    expect(Number(byName["ai_support_bot__latency_ms"]!.value)).toBeGreaterThanOrEqual(0);
    expect(byName["ai_support_bot__error"]!.value).toBeNull(); // occurrence metric
    for (const m of eventSink.metrics) {
      expect(m.identifier).toBe("user_42");
    }
  });

  it("always emits latency, only emits quality/cost/error when present", async () => {
    const { reins, eventSink } = setup();
    const cfg = await getCfg(reins);

    await cfg.startRun().end({ inputTokens: 10 });

    const names = eventSink.metrics.map((m) => m.name);
    expect(names).toEqual(["ai_support_bot__latency_ms"]);
  });

  it("uses an explicit latencyMs instead of the run timer, and ignores invalid overrides", async () => {
    const records: RunRecord[] = [];
    const { reins, eventSink } = setup({ onRun: (r) => records.push(r) });
    const cfg = await getCfg(reins);

    await cfg.startRun().end({ latencyMs: 1234.4 });
    await cfg.startRun().end({ latencyMs: -5 });

    const latencies = eventSink.metrics
      .filter((m) => m.name === "ai_support_bot__latency_ms")
      .map((m) => Number(m.value));
    expect(latencies[0]).toBe(1234);
    expect(latencies[1]).toBeGreaterThanOrEqual(0);
    expect(latencies[1]).toBeLessThan(1000);
    expect(records[0]!.latency_ms).toBe(1234);
  });

  it("emits no error event when error is false", async () => {
    const { reins, eventSink } = setup();
    const cfg = await getCfg(reins);

    await cfg.startRun().end({ error: false, score: 1 });

    const names = eventSink.metrics.map((m) => m.name).sort();
    expect(names).toEqual(["ai_support_bot__latency_ms", "ai_support_bot__quality"].sort());
  });

  it("sends a collector record with the SPEC §5.1 shape on flush", async () => {
    const { reins, collectorFetch } = setup();
    const cfg = await getCfg(reins);

    const run = cfg.startRun();
    await run.end({ inputTokens: 812, outputTokens: 140, costUsd: 0.0004, error: false, score: 0.86 });
    await reins.flush();

    expect(collectorFetch.calls).toHaveLength(1);
    const call = collectorFetch.calls[0]!;
    expect(call.method).toBe("POST");
    expect(call.url).toBe("https://control.test/v1/runs");
    expect(call.headers["authorization"]).toBe("Bearer k");

    const body = call.body as { runs: RunRecord[] };
    expect(body.runs).toHaveLength(1);
    const record = body.runs[0]!;
    expect(record.id).toBe(cfg.runId); // first run on a config uses cfg.runId
    expect(record.config_key).toBe("support_bot");
    expect(record.feature).toBe("ai_support_bot");
    expect(record.variant).toBe("candidate");
    expect(record.environment).toBe("development");
    expect(record.identity_hash).toBe(sha256Hex("user_42"));
    expect(record.identity_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(record.session_id).toBe("conv_9");
    expect(record.latency_ms).toBeGreaterThanOrEqual(0);
    expect(record.input_tokens).toBe(812);
    expect(record.output_tokens).toBe(140);
    expect(record.cost_usd).toBe(0.0004);
    expect(record.error).toBe(false);
    expect(record.score).toBe(0.86);
    expect(Date.parse(record.ts)).not.toBeNaN();
  });

  it("mints a fresh run id for the second run on the same config", async () => {
    const { reins, collectorFetch } = setup();
    const cfg = await getCfg(reins);

    const first = cfg.startRun();
    const second = cfg.startRun();
    expect(first.runId).toBe(cfg.runId);
    expect(second.runId).not.toBe(cfg.runId);

    await first.end({});
    await second.end({});
    await reins.flush();

    const body = collectorFetch.calls[0]!.body as { runs: RunRecord[] };
    const ids = body.runs.map((r) => r.id);
    expect(new Set(ids).size).toBe(2);
  });

  it("ignores a second end() on the same run", async () => {
    const { reins, eventSink, messages } = setup();
    const cfg = await getCfg(reins);

    const run = cfg.startRun();
    await run.end({ score: 0.5 });
    await run.end({ score: 0.9 });

    expect(eventSink.metrics.filter((m) => m.name === "ai_support_bot__quality")).toHaveLength(1);
    expect(messages.warn.some((m) => m.includes("already ended"))).toBe(true);
  });

  it("calls the onRun hook with the record and config, swallowing hook errors", async () => {
    const seen: RunRecord[] = [];
    const { reins, messages } = setup({
      onRun: (record) => {
        seen.push(record);
        throw new Error("langfuse down");
      },
    });
    const cfg = await getCfg(reins);

    await cfg.startRun().end({ score: 0.7 }); // must not reject

    expect(seen).toHaveLength(1);
    expect(seen[0]!.score).toBe(0.7);
    expect(messages.warn.some((m) => m.includes("onRun hook failed"))).toBe(true);
  });

  it("works without a collector configured", async () => {
    const { reins, eventSink } = setup({ collector: false });
    const cfg = await getCfg(reins);

    await cfg.startRun().end({ score: 0.5 });
    expect(eventSink.metrics.some((m) => m.name === "ai_support_bot__quality")).toBe(true);
  });

  it("uses the Flagsmith option key for the collector record variant when present", async () => {
    const { reins, flagSource, collectorFetch } = setup();
    flagSource.handler = () => ({
      enabled: true,
      value: flagValue({ variant: "candidate" }), // label in the JSON value...
      inExperiment: true,
      variantKey: "mv-option-key", // ...differs from the Flagsmith option key
      experimentId: 7,
    });
    const cfg = await getCfg(reins);

    await cfg.startRun().end({});
    await reins.flush();

    const record = (collectorFetch.calls[0]!.body as { runs: RunRecord[] }).runs[0]!;
    expect(record.variant).toBe("mv-option-key"); // matches what exposures are attributed by
    expect(cfg.variant).toBe("candidate");
  });

  it("batches several runs into one collector POST", async () => {
    const { reins, collectorFetch } = setup();
    const cfg = await getCfg(reins);

    await cfg.startRun().end({});
    await cfg.startRun().end({});
    await cfg.startRun().end({});
    await reins.flush();

    expect(collectorFetch.calls).toHaveLength(1);
    expect((collectorFetch.calls[0]!.body as { runs: RunRecord[] }).runs).toHaveLength(3);
  });
});
