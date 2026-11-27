import { describe, expect, it } from "vitest";
import type { RunRecord } from "reins/wire";
import { GuardLoop } from "../src/guard-loop.js";
import { buildApp, readBodyWithLimit } from "../src/server.js";
import { InMemoryStore } from "../src/store.js";
import { FakeAdmin, testConfig } from "./helpers.js";

function makeApp() {
  const store = new InMemoryStore();
  const admin = new FakeAdmin();
  const config = testConfig();
  const guardLoop = new GuardLoop({
    store,
    admin,
    config,
    getHealthWebhookUrl: async () => "https://flagsmith.example.com/wh/",
  });
  const app = buildApp({ store, admin, config, guardLoop });
  return { app, store, admin, config };
}

function validRun(overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    id: crypto.randomUUID(),
    config_key: "demo",
    feature: "ai_demo",
    variant: "control",
    environment: "Development",
    identity_hash: "abc123",
    session_id: null,
    latency_ms: 123,
    input_tokens: 10,
    output_tokens: 20,
    cost_usd: 0.0001,
    error: false,
    score: 0.9,
    ts: new Date().toISOString(),
    ...overrides,
  };
}

const COLLECTOR = { Authorization: "Bearer test-collector-key" };

function postRuns(runs: unknown[], extra: Record<string, unknown> = {}) {
  return app0.app.request("/v1/runs", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...COLLECTOR },
    body: JSON.stringify({ runs, ...extra }),
  });
}

let app0: ReturnType<typeof makeApp>;

describe("collector — POST /v1/runs", () => {
  it("rejects requests without the collector key (401)", async () => {
    app0 = makeApp();
    const res = await app0.app.request("/v1/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ runs: [validRun()] }),
    });
    expect(res.status).toBe(401);

    const wrong = await app0.app.request("/v1/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer nope" },
      body: JSON.stringify({ runs: [validRun()] }),
    });
    expect(wrong.status).toBe(401);
  });

  it("accepts a valid batch and stores the runs", async () => {
    app0 = makeApp();
    const res = await postRuns([validRun(), validRun()]);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ accepted: 2, rejected: 0, reasons: {} });
    expect(app0.store.runs).toHaveLength(2);
  });

  it("rejects invalid records individually and reports the count", async () => {
    app0 = makeApp();
    const res = await postRuns([
      validRun(),
      { ...validRun(), score: 1.5 }, // score out of range
      { ...validRun(), latency_ms: -1 }, // negative latency
      { garbage: true },
    ]);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ accepted: 1, rejected: 3, reasons: { invalid: 3 } });
    expect(app0.store.runs).toHaveLength(1);
  });

  it("re-delivery is idempotent (duplicate ids skipped)", async () => {
    app0 = makeApp();
    const run = validRun();
    for (let i = 0; i < 2; i++) {
      const res = await postRuns([run]);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ accepted: i === 0 ? 1 : 0, rejected: 0, reasons: {} });
    }
  });

  it("returns 413 over 2 MiB", async () => {
    app0 = makeApp();
    const big = { runs: [validRun()], pad: "x".repeat(2 * 1024 * 1024) };
    const res = await app0.app.request("/v1/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...COLLECTOR },
      body: JSON.stringify(big),
    });
    expect(res.status).toBe(413);
  });

  it("returns 400 for malformed bodies", async () => {
    app0 = makeApp();
    for (const body of ["not json", JSON.stringify({}), JSON.stringify({ runs: [] })]) {
      const res = await app0.app.request("/v1/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...COLLECTOR },
        body,
      });
      expect(res.status).toBe(400);
    }
  });

  it("M5: rejects non-UUID ids per record without 500ing the batch", async () => {
    app0 = makeApp();
    const res = await postRuns([validRun({ id: "not-a-uuid" }), validRun()]);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ accepted: 1, rejected: 1, reasons: { invalid: 1 } });
  });

  it("M4: rejects ts older than 24h or more than 5m in the future", async () => {
    app0 = makeApp();
    const old = new Date(Date.now() - 25 * 60 * 60_000).toISOString();
    const future = new Date(Date.now() + 10 * 60_000).toISOString();
    const res = await postRuns([
      validRun({ ts: old }),
      validRun({ ts: future }),
      validRun({ ts: new Date(Date.now() - 23 * 60 * 60_000).toISOString() }),
    ]);
    expect(await res.json()).toEqual({
      accepted: 1,
      rejected: 2,
      reasons: { ts_out_of_window: 2 },
    });
  });

  it("M6: rejects unknown environments (case-insensitive match on configured names)", async () => {
    app0 = makeApp();
    const res = await postRuns([
      validRun({ environment: "production" }), // configured, different case → accepted
      validRun({ environment: "Staging" }),
    ]);
    expect(await res.json()).toEqual({
      accepted: 1,
      rejected: 1,
      reasons: { unknown_environment: 1 },
    });
  });

  it("validates ts as ISO 8601", async () => {
    app0 = makeApp();
    const res = await postRuns([validRun({ ts: "yesterday" })]);
    expect(await res.json()).toEqual({ accepted: 0, rejected: 1, reasons: { invalid: 1 } });
  });
});

describe("M3 — streaming body limit", () => {
  it("cancels the reader as soon as the limit is exceeded (no full buffering)", async () => {
    const chunk = new Uint8Array(1024).fill(120);
    let reads = 0;
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        reads += 1;
        controller.enqueue(chunk); // infinite source
      },
      cancel() {
        cancelled = true;
      },
    });
    const result = await readBodyWithLimit(stream, 3 * 1024);
    expect(result.ok).toBe(false);
    expect(cancelled).toBe(true);
    expect(reads).toBeLessThanOrEqual(5); // stopped right after exceeding, not drained
  });

  it("reads small bodies fully", async () => {
    const text = JSON.stringify({ hello: "world" });
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(text));
        controller.close();
      },
    });
    const result = await readBodyWithLimit(stream, 1024);
    expect(result).toEqual({ ok: true, text });
  });
});

describe("healthz", () => {
  it("GET /healthz is unauthenticated", async () => {
    app0 = makeApp();
    const res = await app0.app.request("/healthz");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true });
  });
});
