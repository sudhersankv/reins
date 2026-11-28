import { describe, expect, it } from "vitest";
import type { RunRecord } from "reins/wire";
import { GuardLoop } from "../src/guard-loop.js";
import { DEFAULT_THRESHOLDS } from "../src/guardrails.js";
import { InMemoryStore, type NewRollout, type RolloutRow } from "../src/store.js";
import { FakeAdmin, testConfig } from "./helpers.js";

const NOW = new Date("2026-11-27T12:00:00Z");

function run(variant: string, overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    id: crypto.randomUUID(),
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
    ts: NOW.toISOString(),
    ...overrides,
  };
}

function seedWindow(store: InMemoryStore, candidateScore: number, controlScore: number): Promise<number> {
  const runs: RunRecord[] = [];
  for (let i = 0; i < 40; i++) {
    runs.push(run("control", { score: controlScore }));
    runs.push(run("candidate", { score: candidateScore }));
  }
  return store.insertRuns(runs);
}

function makeRollout(overrides: Partial<NewRollout> = {}): NewRollout {
  return {
    id: crypto.randomUUID(),
    feature: "ai_demo",
    featureId: 7,
    environment: "Development",
    candidateKey: "candidate",
    candidateOptionId: 1001,
    mode: "rollout",
    experimentId: null,
    state: "canary",
    stepIndex: 0,
    steps: [5, 25, 50, 100],
    thresholds: { ...DEFAULT_THRESHOLDS },
    windowMinutes: 10,
    createdBy: "test",
    ...overrides,
  };
}

function setup() {
  const store = new InMemoryStore();
  store.now = () => NOW; // pin the window clock to the seeded runs' timestamps
  const admin = new FakeAdmin();
  const config = testConfig();
  const loop = new GuardLoop({
    store,
    admin,
    config,
    getHealthWebhookUrl: async () => "https://flagsmith.example.com/wh/",
    now: () => NOW,
  });
  return { store, admin, config, loop };
}

describe("guard loop — breach path", () => {
  it("breach on quality: weight → 0, health unhealthy with numbers, audit written", async () => {
    const { store, admin, loop } = setup();
    await seedWindow(store, 0.45, 0.88); // candidate much worse
    const rollout = await store.createRollout(makeRollout());

    await loop.tick();

    const fresh = await store.getRollout(rollout.id);
    expect(fresh!.state).toBe("rolled_back");
    expect(fresh!.pendingAction).toBe(null); // settled immediately

    // Weight zeroed via the Admin API.
    expect(admin.weightCalls).toEqual([{ optionId: 1001, weight: 0 }]);

    // Feature Health unhealthy with the exact numbers.
    expect(admin.healthEvents).toHaveLength(1);
    const health = admin.healthEvents[0]!;
    expect(health.status).toBe("unhealthy");
    expect(health.feature).toBe("ai_demo");
    expect(health.textBlocks[0]!.text).toContain("quality 0.45 vs 0.88");

    // Audit: breach event with numbers + applied marker.
    const actions = store.audit.map((a) => a.action);
    expect(actions).toContain("breach");
    expect(actions).toContain("rollback_applied");
    const breach = store.audit.find((a) => a.action === "breach")!;
    expect(breach.actor).toBe("system");
    const details = breach.details as { evaluation: { reasons: { message: string }[] } };
    expect(details.evaluation.reasons[0]!.message).toContain("quality 0.45 vs 0.88");
  });

  it("healthy candidate: nothing happens", async () => {
    const { store, admin, loop } = setup();
    await seedWindow(store, 0.9, 0.88);
    const rollout = await store.createRollout(makeRollout());
    await loop.tick();
    expect((await store.getRollout(rollout.id))!.state).toBe("canary");
    expect(admin.weightCalls).toHaveLength(0);
    expect(store.audit).toHaveLength(0);
  });

  it("insufficient data: no judgement", async () => {
    const { store, admin, loop } = setup();
    await store.insertRuns([run("candidate", { score: 0.01 })]); // 1 run only
    const rollout = await store.createRollout(makeRollout());
    await loop.tick();
    expect((await store.getRollout(rollout.id))!.state).toBe("canary");
    expect(admin.weightCalls).toHaveLength(0);
  });

  it("runs outside the window are ignored", async () => {
    const { store, admin, loop } = setup();
    const old = new Date(NOW.getTime() - 60 * 60_000).toISOString();
    const runs: RunRecord[] = [];
    for (let i = 0; i < 40; i++) {
      runs.push(run("control", { score: 0.88, ts: old }), run("candidate", { score: 0.01, ts: old }));
    }
    await store.insertRuns(runs);
    const rollout = await store.createRollout(makeRollout());
    await loop.tick();
    expect((await store.getRollout(rollout.id))!.state).toBe("canary");
    expect(admin.weightCalls).toHaveLength(0);
  });
});

describe("guard loop — experiment mode", () => {
  it("breach completes the experiment with decision control (no weight change)", async () => {
    const { store, admin, loop } = setup();
    await seedWindow(store, 0.45, 0.88);
    const rollout = await store.createRollout(
      makeRollout({ mode: "experiment", experimentId: 500, steps: [50], state: "full" }),
    );
    admin.experiments.push({ id: 500, name: "x", feature: 7, status: "running" });

    await loop.tick();

    expect((await store.getRollout(rollout.id))!.state).toBe("rolled_back");
    expect(admin.completedExperiments).toEqual([{ id: 500, decision: "control", variant: undefined }]);
    expect(admin.weightCalls).toHaveLength(0); // env weights do NOT affect experiment traffic
    expect(admin.healthEvents[0]!.status).toBe("unhealthy");
  });
});

describe("guard loop — crash safety and retries", () => {
  it("Flagsmith failure keeps the rollback pending and retries next tick", async () => {
    const { store, admin, loop } = setup();
    await seedWindow(store, 0.45, 0.88);
    const rollout = await store.createRollout(makeRollout());

    admin.failAlways.add("setOptionWeight"); // outage
    await loop.tick();
    let fresh = await store.getRollout(rollout.id);
    expect(fresh!.state).toBe("rolled_back"); // state written before side effects
    expect(fresh!.pendingAction).toBe("rollback");
    expect(fresh!.lastError).toContain("flagsmith down");
    expect(store.audit.some((a) => a.action === "side_effect_failed")).toBe(true);

    admin.failAlways.delete("setOptionWeight"); // recovery
    await loop.tick();
    fresh = await store.getRollout(rollout.id);
    expect(fresh!.pendingAction).toBe(null);
    expect(fresh!.lastError).toBe(null);
    expect(admin.weightCalls).toEqual([{ optionId: 1001, weight: 0 }]);
    expect(store.audit.some((a) => a.action === "rollback_applied")).toBe(true);
  });

  it("a fresh loop instance re-converges a half-applied rollback (restart)", async () => {
    const { store, admin } = setup();
    // Simulate a crash right after the state write: rolled_back + pending, no effects applied.
    const rollout = await store.createRollout(makeRollout({ state: "rolled_back" }));
    await store.updateRollout(rollout.id, {
      pendingAction: "rollback",
      pendingDetails: { reasons: [{ rule: "quality", message: "quality 0.45 vs 0.88, threshold −0.10", controlValue: 0.88, candidateValue: 0.45, threshold: 0.1 }] },
    }, rollout.version);

    const loop2 = new GuardLoop({
      store,
      admin,
      config: testConfig(),
      getHealthWebhookUrl: async () => "https://flagsmith.example.com/wh/",
    });
    await loop2.tick();

    expect(admin.weightCalls).toEqual([{ optionId: 1001, weight: 0 }]);
    expect(admin.healthEvents[0]!.textBlocks[0]!.text).toContain("quality 0.45 vs 0.88");
    expect((await store.getRollout(rollout.id))!.pendingAction).toBe(null);
  });

  it("a half-applied finalize (experiment mode) is retried with decision variant", async () => {
    const { store, admin } = setup();
    const rollout = await store.createRollout(
      makeRollout({ mode: "experiment", experimentId: 501, steps: [50], state: "done" }),
    );
    admin.experiments.push({ id: 501, name: "x", feature: 7, status: "running" });
    await store.updateRollout(rollout.id, { pendingAction: "finalize" }, rollout.version);

    const loop = new GuardLoop({
      store,
      admin,
      config: testConfig(),
      getHealthWebhookUrl: async () => "https://flagsmith.example.com/wh/",
    });
    await loop.tick();
    expect(admin.completedExperiments).toEqual([{ id: 501, decision: "variant", variant: 1001 }]);
    expect((await store.getRollout(rollout.id))!.pendingAction).toBe(null);
  });
});

describe("guard loop — human actions via applyEvent", () => {
  it("start sets the canary weight through the admin client (crash-safe)", async () => {
    const { store, admin, loop } = setup();
    const rollout = await store.createRollout(makeRollout({ state: "draft" }));

    const started = await loop.applyEvent(rollout, "start", { kind: "human", name: "ada" });
    expect(started.ok).toBe(true);
    const fresh = await store.getRollout(rollout.id);
    expect(fresh!.state).toBe("canary");
    expect(fresh!.pendingAction).toBe(null);
    expect(admin.weightCalls).toEqual([{ optionId: 1001, weight: 5 }]);
    expect(store.audit.find((a) => a.action === "start")!.actor).toBe("ada");
  });

  it("approve to the next step sets its weight", async () => {
    const { store, admin, loop } = setup();
    const rollout = await store.createRollout(makeRollout({ state: "canary", stepIndex: 0 }));
    const r = await loop.applyEvent(rollout, "approve", { kind: "human", name: "ada" });
    expect(r.ok).toBe(true);
    expect((await store.getRollout(rollout.id))!.state).toBe("ramp");
    expect(admin.weightCalls).toEqual([{ optionId: 1001, weight: 25 }]);
  });

  it("start in experiment mode does NOT touch env weights", async () => {
    const { store, admin, loop } = setup();
    const rollout = await store.createRollout(
      makeRollout({ mode: "experiment", experimentId: 502, steps: [50], state: "draft" }),
    );
    const r = await loop.applyEvent(rollout, "start", { kind: "human", name: "ada" });
    expect(r.ok).toBe(true);
    expect((await store.getRollout(rollout.id))!.state).toBe("full");
    expect(admin.weightCalls).toHaveLength(0);
  });

  it("a failed start weight-set stays pending and retries on the next tick", async () => {
    const { store, admin, loop } = setup();
    const rollout = await store.createRollout(makeRollout({ state: "draft" }));
    admin.failOnce.add("setOptionWeight");
    const r = await loop.applyEvent(rollout, "start", { kind: "human", name: "ada" });
    expect(r.ok).toBe(true); // state persisted; side effect pending
    let fresh = await store.getRollout(rollout.id);
    expect(fresh!.state).toBe("canary");
    expect(fresh!.pendingAction).toBe("set_weight");

    await loop.tick(); // retry succeeds
    fresh = await store.getRollout(rollout.id);
    expect(fresh!.pendingAction).toBe(null);
    expect(admin.weightCalls).toEqual([{ optionId: 1001, weight: 5 }]);
  });

  it("system cannot start (D4)", async () => {
    const { store, loop } = setup();
    const rollout = await store.createRollout(makeRollout({ state: "draft" }));
    const r = await loop.applyEvent(rollout, "start", { kind: "system" });
    expect(r.ok).toBe(false);
    expect((await store.getRollout(rollout.id))!.state).toBe("draft");
  });

  it("manual rollback by a human applies rollback side effects", async () => {
    const { store, admin, loop } = setup();
    const rollout = await store.createRollout(makeRollout({ state: "ramp", stepIndex: 1 }));
    const r = await loop.applyEvent(rollout, "manual_rollback", { kind: "human", name: "grace" });
    expect(r.ok).toBe(true);
    const fresh = (await store.getRollout(rollout.id)) as RolloutRow;
    expect(fresh.state).toBe("rolled_back");
    expect(admin.weightCalls).toEqual([{ optionId: 1001, weight: 0 }]);
    expect(store.audit.find((a) => a.action === "manual_rollback")!.actor).toBe("grace");
  });

  it("resolve posts a healthy event", async () => {
    const { store, admin, loop } = setup();
    const rollout = await store.createRollout(makeRollout({ state: "rolled_back" }));
    const r = await loop.applyEvent(rollout, "resolve", { kind: "human", name: "ada" });
    expect(r.ok).toBe(true);
    expect(admin.healthEvents[0]!.status).toBe("healthy");
    expect((await store.getRollout(rollout.id))!.state).toBe("done");
  });
});

describe("H1 — optimistic concurrency: the breach always wins", () => {
  it("stale approve after a persisted breach → 409 state_changed, no weight re-applied", async () => {
    const { store, admin, loop } = setup();
    const rollout = await store.createRollout(makeRollout({ state: "canary" }));

    // The system breaches first (wins the write race).
    const breached = await loop.applyEvent(rollout, "breach", { kind: "system" }, {});
    expect(breached.ok).toBe(true);
    expect((await store.getRollout(rollout.id))!.state).toBe("rolled_back");
    expect(admin.weightCalls).toEqual([{ optionId: 1001, weight: 0 }]);

    // The human's approve was built on the STALE snapshot (state canary, old version).
    const staleApprove = await loop.applyEvent(rollout, "approve", { kind: "human", name: "ada" });
    expect(staleApprove.ok).toBe(false);
    if (!staleApprove.ok) {
      expect(staleApprove.code).toBe("state_changed");
      expect(staleApprove.error).toContain("state changed, reload");
    }
    // No set_weight(25) was ever applied after the breach.
    expect(admin.weightCalls).toEqual([{ optionId: 1001, weight: 0 }]);
    expect((await store.getRollout(rollout.id))!.state).toBe("rolled_back");
  });

  it("breach re-decides after losing the race to approve and still rolls back", async () => {
    const { store, admin, loop } = setup();
    const rollout = await store.createRollout(makeRollout({ state: "canary" }));

    // Human approve wins the write first (ramp 25 applied).
    const approved = await loop.applyEvent(rollout, "approve", { kind: "human", name: "ada" });
    expect(approved.ok).toBe(true);
    expect(admin.weightCalls).toEqual([{ optionId: 1001, weight: 25 }]);

    // The guard's breach was computed from the STALE canary snapshot — it must re-decide.
    const breached = await loop.applyEvent(rollout, "breach", { kind: "system" }, {});
    expect(breached.ok).toBe(true);
    const fresh = await store.getRollout(rollout.id);
    expect(fresh!.state).toBe("rolled_back");
    expect(admin.weightCalls.at(-1)).toEqual({ optionId: 1001, weight: 0 });
  });

  it("store-level: two updates with the same version → exactly one applies", async () => {
    const { store } = setup();
    const rollout = await store.createRollout(makeRollout({ state: "canary" }));
    const first = await store.updateRollout(rollout.id, { state: "ramp", stepIndex: 1 }, rollout.version);
    const second = await store.updateRollout(rollout.id, { state: "rolled_back" }, rollout.version);
    expect(first).toBe(true);
    expect(second).toBe(false);
    expect((await store.getRollout(rollout.id))!.state).toBe("ramp");
    expect((await store.getRollout(rollout.id))!.version).toBe(rollout.version + 1);
  });
});

describe("H2 — a pending rollback blocks further actions", () => {
  it("resolve during an unapplied rollback → 409 rollback_pending; OK after it settles", async () => {
    const { store, admin, loop } = setup();
    await seedWindow(store, 0.45, 0.88);
    const rollout = await store.createRollout(makeRollout());

    admin.failAlways.add("setOptionWeight"); // Flagsmith down: rollback cannot apply
    await loop.tick();
    const stuck = (await store.getRollout(rollout.id))!;
    expect(stuck.state).toBe("rolled_back");
    expect(stuck.pendingAction).toBe("rollback");

    const resolvedEarly = await loop.applyEvent(stuck, "resolve", { kind: "human", name: "ada" });
    expect(resolvedEarly.ok).toBe(false);
    if (!resolvedEarly.ok) expect(resolvedEarly.code).toBe("rollback_pending");

    admin.failAlways.delete("setOptionWeight"); // Flagsmith back
    await loop.tick();
    const settled = (await store.getRollout(rollout.id))!;
    expect(settled.pendingAction).toBe(null);

    const resolved = await loop.applyEvent(settled, "resolve", { kind: "human", name: "ada" });
    expect(resolved.ok).toBe(true);
    expect(admin.healthEvents.at(-1)!.status).toBe("healthy");
  });
});

describe("H3 — a failing set_weight never disables the guard", () => {
  it("breach supersedes a stuck set_weight; evaluation continues every tick", async () => {
    const { store, admin, loop } = setup();
    await seedWindow(store, 0.45, 0.88);
    const rollout = await store.createRollout(makeRollout({ state: "canary" }));
    await store.updateRollout(
      rollout.id,
      { pendingAction: "set_weight", pendingDetails: { weight: 5 } },
      rollout.version,
    );
    admin.failAlways.add("setOptionWeight"); // set_weight can never succeed

    await loop.tick(); // settle fails, but the guard still evaluates → breach
    const fresh = (await store.getRollout(rollout.id))!;
    expect(fresh.state).toBe("rolled_back");
    expect(fresh.pendingAction).toBe("rollback"); // superseded the stuck set_weight
    expect(store.audit.some((a) => a.action === "breach")).toBe(true);
  });

  it("failure audits are bounded: one per distinct message per 10 min, counter in lastError", async () => {
    const { store, admin, loop } = setup();
    let now = NOW.getTime();
    const timedLoop = new GuardLoop({
      store,
      admin,
      config: testConfig(),
      getHealthWebhookUrl: async () => "https://flagsmith.example.com/wh/",
      now: () => new Date(now),
    });
    const rollout = await store.createRollout(makeRollout({ state: "rolled_back" }));
    await store.updateRollout(
      rollout.id,
      { pendingAction: "rollback", pendingDetails: { reasons: [] } },
      rollout.version,
    );
    admin.failAlways.add("setOptionWeight");

    await timedLoop.tick();
    await timedLoop.tick();
    await timedLoop.tick();
    const failures = store.audit.filter((a) => a.action === "side_effect_failed");
    expect(failures).toHaveLength(1); // bounded
    const stuck = (await store.getRollout(rollout.id))!;
    expect(stuck.lastError).toContain("failed 3x in a row");

    now += 11 * 60_000; // 11 minutes later → a new audit is allowed
    await timedLoop.tick();
    expect(store.audit.filter((a) => a.action === "side_effect_failed")).toHaveLength(2);
  });
});

describe("L2 — experiment-mode pause/resume drive the Flagsmith experiment", () => {
  it("pause → pauseExperiment, resume → startExperiment", async () => {
    const { store, admin, loop } = setup();
    const rollout = await store.createRollout(
      makeRollout({ mode: "experiment", experimentId: 600, steps: [50], state: "full" }),
    );
    admin.experiments.push({ id: 600, name: "x", feature: 7, status: "running" });

    const paused = await loop.applyEvent(rollout, "pause", { kind: "human", name: "ada" });
    expect(paused.ok).toBe(true);
    expect(admin.pausedExperiments).toEqual([600]);
    expect((await store.getRollout(rollout.id))!.state).toBe("paused");

    const resumed = await loop.applyEvent(
      (await store.getRollout(rollout.id))!,
      "resume",
      { kind: "human", name: "ada" },
    );
    expect(resumed.ok).toBe(true);
    expect(admin.startedExperiments).toContain(600);
    expect((await store.getRollout(rollout.id))!.state).toBe("full");
    expect(admin.weightCalls).toHaveLength(0); // never touches env weights
  });
});

describe("L5 — completeExperiment conflict surfaces instead of silently succeeding", () => {
  it("settlePending clears the pending action and audits side_effect_conflict", async () => {
    const { store, admin } = setup();
    const rollout = await store.createRollout(
      makeRollout({ mode: "experiment", experimentId: 601, steps: [50], state: "rolled_back" }),
    );
    admin.experiments.push({ id: 601, name: "x", feature: 7, status: "running" });
    admin.conflictOnComplete = { id: 601, requested: "control", actual: "variant" };
    await store.updateRollout(
      rollout.id,
      { pendingAction: "rollback", pendingDetails: { reasons: [] } },
      rollout.version,
    );

    const loop = new GuardLoop({
      store,
      admin,
      config: testConfig(),
      getHealthWebhookUrl: async () => "https://flagsmith.example.com/wh/",
    });
    await loop.tick();

    const fresh = (await store.getRollout(rollout.id))!;
    expect(fresh.pendingAction).toBe(null);
    expect(fresh.lastError).toContain("conflict");
    const conflict = store.audit.find((a) => a.action === "side_effect_conflict");
    expect(conflict).toBeDefined();
    expect(conflict!.details).toMatchObject({ requested: "control", actual: "variant" });
  });
});

describe("L4 — advisory lock lifecycle", () => {
  it("lock error stops ticking and re-acquires with backoff", async () => {
    const store = new InMemoryStore();
    const admin = new FakeAdmin();
    const errors: Array<(e: Error) => void> = [];
    let acquisitions = 0;
    store.acquireLoopLock = async () => {
      acquisitions += 1;
      return {
        release: async () => {},
        onError: (h) => {
          errors.push(h);
        },
      };
    };
    const loop = new GuardLoop({
      store,
      admin,
      config: testConfig({ guardIntervalMs: 10_000 }),
      getHealthWebhookUrl: async () => "https://flagsmith.example.com/wh/",
      lockRetryBaseMs: 20,
    });
    const firstTry = await loop.start();
    expect(firstTry).toBe(true);
    expect(loop.lockHeld).toBe(true);
    expect(acquisitions).toBe(1);

    errors[0]!(new Error("connection reset")); // simulate the lock connection dying
    await new Promise((r) => setTimeout(r, 150)); // backoff 20ms → re-acquire
    expect(acquisitions).toBeGreaterThanOrEqual(2);
    expect(loop.lockHeld).toBe(true);
    await loop.stop();
    expect(loop.lockHeld).toBe(false);
  });

  it("does not tick while the lock is not held", async () => {
    const store = new InMemoryStore();
    const admin = new FakeAdmin();
    store.acquireLoopLock = async () => null; // held by "someone else"
    const loop = new GuardLoop({
      store,
      admin,
      config: testConfig({ guardIntervalMs: 10 }),
      getHealthWebhookUrl: async () => "https://flagsmith.example.com/wh/",
      lockRetryBaseMs: 10_000,
    });
    const spyRuns: string[] = [];
    const origTick = loop.tick.bind(loop);
    loop.tick = async () => {
      spyRuns.push("tick");
      return origTick();
    };
    const started = await loop.start();
    expect(started).toBe(false);
    await new Promise((r) => setTimeout(r, 60));
    expect(spyRuns).toHaveLength(0); // never ticked without the lock
    await loop.stop();
  });
});

describe("drift detection (out-of-band changes)", () => {
  /** Drive a rollout into canary with a captured baseline (start settles the weight). */
  async function startInCanary() {
    const { store, admin, loop } = setup();
    const rollout = await store.createRollout(makeRollout({ state: "draft" }));
    const started = await loop.applyEvent(rollout, "start", { kind: "human", name: "ada" });
    expect(started.ok).toBe(true);
    const fresh = (await store.getRollout(rollout.id))!;
    expect(fresh.state).toBe("canary");
    expect(fresh.baseline).not.toBe(null);
    expect(fresh.baseline!.candidateWeight).toBe(5);
    return { store, admin, loop, rollout: fresh };
  }

  it("candidate weight edited in the dashboard → paused with the diff, never reverted", async () => {
    const { store, admin, loop, rollout } = await startInCanary();
    admin.stateRow.multivariate_feature_state_values[0]!.percentage_allocation = 40; // dashboard edit

    await loop.tick();

    const fresh = (await store.getRollout(rollout.id))!;
    expect(fresh.state).toBe("paused");
    const drift = store.audit.find((a) => a.action === "drift_detected");
    expect(drift).toBeDefined();
    expect(drift!.details["diffs"]).toEqual(["candidate weight 5% → 40%"]);
    // The human's edit is NOT reverted: no write after the initial start weight.
    expect(admin.weightCalls).toEqual([{ optionId: 1001, weight: 5 }]);
    // No Feature Health event for drift (audit-only by design).
    expect(admin.healthEvents).toHaveLength(0);
  });

  it("flag disabled in the dashboard → paused", async () => {
    const { store, admin, loop, rollout } = await startInCanary();
    admin.stateRow.enabled = false;
    await loop.tick();
    expect((await store.getRollout(rollout.id))!.state).toBe("paused");
    const drift = store.audit.find((a) => a.action === "drift_detected");
    expect(drift!.details["diffs"]).toEqual(["flag enabled → disabled"]);
  });

  it("control value edited → paused (diff names the field, not the value)", async () => {
    const { store, admin, loop, rollout } = await startInCanary();
    admin.stateRow.feature_state_value = JSON.stringify({
      reins: 1, variant: "control", model: "demo/edited", prompt: "demo@9",
    });
    await loop.tick();
    expect((await store.getRollout(rollout.id))!.state).toBe("paused");
    const drift = store.audit.find((a) => a.action === "drift_detected");
    expect(drift!.details["diffs"]).toEqual(["control value changed outside Reins"]);
    expect(JSON.stringify(drift!.details)).not.toContain("demo/edited");
  });

  it("option added or removed → paused", async () => {
    const { store, admin, loop, rollout } = await startInCanary();
    admin.features[0]!.multivariate_options.push({
      id: 1002, key: "concise", string_value: "{}", default_percentage_allocation: 0,
      type: "unicode", feature: 7,
    });
    await loop.tick();
    expect((await store.getRollout(rollout.id))!.state).toBe("paused");
    expect(store.audit.find((a) => a.action === "drift_detected")!.details["diffs"]).toEqual([
      "options added outside Reins: 1002:concise",
    ]);
  });

  it("no drift → no pause; identical state is quiet", async () => {
    const { store, loop, rollout } = await startInCanary();
    await loop.tick();
    expect((await store.getRollout(rollout.id))!.state).toBe("canary");
    expect(store.audit.some((a) => a.action === "drift_detected")).toBe(false);
  });

  it("Flagsmith read failure → no drift verdict, rollout untouched", async () => {
    const { store, admin, loop, rollout } = await startInCanary();
    admin.failAlways.add("getEnvFeatureState");
    await loop.tick();
    expect((await store.getRollout(rollout.id))!.state).toBe("canary");
    expect(store.audit.some((a) => a.action === "drift_detected")).toBe(false);
  });

  it("experiment mode is skipped (Flagsmith owns the split)", async () => {
    const { store, admin, loop } = setup();
    const rollout = await store.createRollout(
      makeRollout({ mode: "experiment", experimentId: 700, steps: [50], state: "full" }),
    );
    admin.experiments.push({ id: 700, name: "x", feature: 7, status: "running" });
    admin.stateRow.multivariate_feature_state_values[0]!.percentage_allocation = 99;
    await loop.tick();
    expect((await store.getRollout(rollout.id))!.state).toBe("full");
    expect(store.audit.some((a) => a.action === "drift_detected")).toBe(false);
  });

  it("human resume accepts the drifted state (drift_accepted); approve continues from there", async () => {
    const { store, admin, loop, rollout } = await startInCanary();
    admin.stateRow.multivariate_feature_state_values[0]!.percentage_allocation = 40;
    await loop.tick(); // drift pause
    expect((await store.getRollout(rollout.id))!.state).toBe("paused");

    const pausedRow = (await store.getRollout(rollout.id))!;
    const resumed = await loop.applyEvent(pausedRow, "resume", { kind: "human", name: "grace" });
    expect(resumed.ok).toBe(true);
    const accepted = store.audit.find((a) => a.action === "drift_accepted");
    expect(accepted).toBeDefined();
    expect(accepted!.actor).toBe("grace");
    const afterResume = (await store.getRollout(rollout.id))!;
    expect(afterResume.baseline!.candidateWeight).toBe(40); // accepted, not reverted

    // Next tick: no new drift (the accepted state is the baseline).
    await loop.tick();
    expect((await store.getRollout(rollout.id))!.state).toBe("canary");
    expect(store.audit.filter((a) => a.action === "drift_detected")).toHaveLength(1);

    // Approve applies the NEXT step as usual.
    const approved = await loop.applyEvent(afterResume, "approve", { kind: "human", name: "grace" });
    expect(approved.ok).toBe(true);
    expect(admin.weightCalls.at(-1)).toEqual({ optionId: 1001, weight: 25 });
  });
});


