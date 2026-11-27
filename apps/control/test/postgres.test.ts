/**
 * Postgres-backed tests (SQL semantics + concurrency). Require TEST_DATABASE_URL pointing at
 * the `reins` database — locally via `fly mpg proxy 1zvn90kwv8x0kpew -p 16380`, e.g.
 *   $env:TEST_DATABASE_URL="postgres://reins:<pw>@127.0.0.1:16380/reins?sslmode=disable"
 * Each run creates a throwaway schema `reins_test_<random>` and drops it afterwards.
 * Without TEST_DATABASE_URL the whole file skips so CI without a database still passes.
 */
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RunRecord } from "reins/wire";
import { GuardLoop } from "../src/guard-loop.js";
import { InMemoryStore, PostgresStore, type ControlStore } from "../src/store.js";
import { FakeAdmin, testConfig } from "./helpers.js";

const TEST_DB = process.env["TEST_DATABASE_URL"];
if (!TEST_DB) {
  console.warn(
    "postgres.test.ts SKIPPED: TEST_DATABASE_URL not set (fly mpg proxy 1zvn90kwv8x0kpew -p 16380)",
  );
}
const describePg = TEST_DB ? describe : describe.skip;

function run(variant: string, overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    id: randomUUID(),
    config_key: "demo",
    feature: "ai_demo",
    variant,
    environment: "Development",
    identity_hash: "h" + Math.random().toString(36).slice(2),
    session_id: null,
    latency_ms: 400,
    input_tokens: 100,
    output_tokens: 50,
    cost_usd: 0.001,
    error: false,
    score: 0.85,
    ts: new Date().toISOString(),
    ...overrides,
  };
}

function makeRolloutRow(state = "canary") {
  return {
    id: randomUUID(),
    feature: "ai_demo",
    featureId: 7,
    environment: "Development",
    candidateKey: "candidate",
    candidateOptionId: 1001,
    mode: "rollout" as const,
    experimentId: null,
    state: state as "canary",
    stepIndex: 0,
    steps: [5, 25, 50, 100],
    thresholds: {
      qualityDrop: 0.1,
      errorRateIncrease: 0.05,
      latencyMultiplier: 1.5,
      costMultiplier: 1.3,
      minRuns: 30,
      minScoredRuns: 30,
    },
    windowMinutes: 10,
    createdBy: "pg-test",
  };
}

describePg("PostgresStore (real Postgres, throwaway schema)", () => {
  const schema = `reins_test_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  let adminPool: pg.Pool;
  let store: PostgresStore;

  beforeAll(async () => {
    adminPool = new pg.Pool({ connectionString: TEST_DB, max: 2 });
    await adminPool.query(`CREATE SCHEMA ${schema}`);
    store = new PostgresStore(TEST_DB!, { schema });
    await store.migrate();
  }, 60_000);

  afterAll(async () => {
    await store.close();
    await adminPool.query(`DROP SCHEMA ${schema} CASCADE`);
    await adminPool.end();
  });

  it("migrations apply idempotently (001 + 002 incl. version column)", async () => {
    await store.migrate(); // second run must be a no-op
    const cols = await adminPool.query(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = $1 AND table_name = 'rollouts'`,
      [schema],
    );
    const names = cols.rows.map((r: { column_name: string }) => r.column_name);
    expect(names).toContain("version");
    expect(names).toContain("pending_action");
  });

  it("insertRuns stores rows and skips duplicates (idempotent re-delivery)", async () => {
    const a = run("control");
    const b = run("candidate");
    expect(await store.insertRuns([a, b])).toBe(2);
    expect(await store.insertRuns([a, b])).toBe(0);
  });

  it("statsPerVariant computes aggregates with percentile_cont", async () => {
    const runs = Array.from({ length: 20 }, (_, i) =>
      run("control", { latency_ms: (i + 1) * 10, score: 0.8 }),
    );
    await store.insertRuns(runs);
    const stats = await store.statsPerVariant("ai_demo", "Development", 10);
    const control = stats.get("control")!;
    expect(control.runs).toBeGreaterThanOrEqual(20);
    expect(control.meanScore).toBeCloseTo(0.8, 2);
    expect(control.p95LatencyMs).toBeGreaterThan(150); // p95 of 10..200 ≈ 190+
    expect(control.errorRate).toBe(0);
    // Case-insensitive environment match.
    const statsDev = await store.statsPerVariant("ai_demo", "development", 10);
    expect(statsDev.get("control")!.runs).toBe(control.runs);
  });

  it("statsExcludingVariant aggregates every non-candidate variant (M2)", async () => {
    const fresh = `reins_test_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    await adminPool.query(`CREATE SCHEMA ${fresh}`);
    const s2 = new PostgresStore(TEST_DB!, { schema: fresh });
    await s2.migrate();
    try {
      await s2.insertRuns([
        run("control", { score: 0.8 }),
        run("baseline", { score: 1.0 }),
        run("candidate", { score: 0.1 }),
      ]);
      const arm = await s2.statsExcludingVariant("ai_demo", "Development", 10, "candidate");
      expect(arm.runs).toBe(2);
      expect(arm.meanScore).toBeCloseTo(0.9, 5);
    } finally {
      await s2.close();
      await adminPool.query(`DROP SCHEMA ${fresh} CASCADE`);
    }
  });

  it("timeseries buckets per minute per variant (Postgres and in-memory)", async () => {
    const ts = new Date();
    ts.setSeconds(10, 0); // same minute bucket
    const stores: [string, ControlStore][] = [
      ["postgres", store],
      ["in-memory", new InMemoryStore()],
    ];
    for (const [kind, s] of stores) {
      await s.insertRuns([
        run("control", { ts: ts.toISOString() }),
        run("control", { ts: ts.toISOString() }),
        run("candidate", { ts: ts.toISOString() }),
      ]);
      const series = await s.timeseries("ai_demo", "Development", 10);
      const control = series.find((b) => b.variant === "control");
      const candidate = series.find((b) => b.variant === "candidate");
      expect(control?.runs, `${kind} control bucket`).toBeGreaterThanOrEqual(2);
      expect(candidate?.runs, `${kind} candidate bucket`).toBeGreaterThanOrEqual(1);
      expect(control!.bucket.startsWith(ts.toISOString().slice(0, 16))).toBe(true);
    }
  });

  it("optimistic concurrency: concurrent updates — exactly one applies (H1)", async () => {
    const rollout = await store.createRollout(makeRolloutRow());
    // Simulate two writers holding the same version snapshot.
    const [approve, breach] = await Promise.all([
      store.updateRollout(rollout.id, { state: "ramp", stepIndex: 1 }, rollout.version),
      store.updateRollout(rollout.id, { state: "rolled_back" }, rollout.version),
    ]);
    expect([approve, breach].filter(Boolean)).toHaveLength(1);
    const fresh = await store.getRollout(rollout.id);
    expect(fresh!.version).toBe(rollout.version + 1);
  });

  it("H1 loop-level: stale approve after a persisted breach → state_changed, weight stays 0", async () => {
    const admin = new FakeAdmin();
    const loop = new GuardLoop({
      store,
      admin,
      config: testConfig(),
      getHealthWebhookUrl: async () => "https://flagsmith.example.com/wh/",
    });
    const rollout = await store.createRollout(makeRolloutRow());

    // The breach persists first (wins the race).
    const breached = await loop.applyEvent(rollout, "breach", { kind: "system" }, {});
    expect(breached.ok).toBe(true);
    expect(admin.weightCalls).toEqual([{ optionId: 1001, weight: 0 }]);

    // The human approve was built on the stale canary snapshot.
    const staleApprove = await loop.applyEvent(rollout, "approve", {
      kind: "human",
      name: "ada",
    });
    expect(staleApprove.ok).toBe(false);
    if (!staleApprove.ok) {
      expect(staleApprove.code).toBe("state_changed");
    }
    // Final state: rolled_back; no set_weight(25) was applied after the breach.
    expect((await store.getRollout(rollout.id))!.state).toBe("rolled_back");
    expect(admin.weightCalls).toEqual([{ optionId: 1001, weight: 0 }]);
  });

  it("advisory lock: only one holder at a time", async () => {
    // Random lock key: the DEPLOYED reins-control holds the production key on this database.
    const lockKey = Math.floor(Math.random() * 2_000_000_000);
    const storeA = new PostgresStore(TEST_DB!, { schema, lockKey });
    const storeB = new PostgresStore(TEST_DB!, { schema, lockKey });
    try {
      const lock1 = await storeA.acquireLoopLock();
      expect(lock1).not.toBe(null);
      const lock2 = await storeB.acquireLoopLock();
      expect(lock2).toBe(null); // held by storeA
      await lock1!.release();
      const lock3 = await storeB.acquireLoopLock();
      expect(lock3).not.toBe(null);
      await lock3!.release();
    } finally {
      await storeA.close();
      await storeB.close();
    }
  });
});
