import { describe, expect, it } from "vitest";
import type { Rollout } from "../api";
import { confirmCopy, legalActions, needsConfirm } from "../lib/actions";

const STEPS = [5, 25, 50, 100];

function rollout(over: Partial<Rollout> = {}): Rollout {
  return {
    id: "r-1",
    feature: "ai_guard_demo",
    environment: "Development",
    candidateKey: "candidate",
    mode: "rollout",
    experimentId: null,
    state: "canary",
    stepIndex: 0,
    steps: STEPS,
    currentWeight: 5,
    thresholds: {
      qualityDrop: 0.1,
      errorRateIncrease: 0.05,
      latencyMultiplier: 1.5,
      costMultiplier: 1.3,
      minRuns: 30,
      minScoredRuns: 30,
    },
    windowMinutes: 10,
    pendingAction: null,
    lastError: null,
    createdBy: "sudhi",
    createdAt: "2026-11-27T12:00:00.000Z",
    updatedAt: "2026-11-27T12:00:00.000Z",
    ...over,
  };
}

describe("legalActions (mirrors the server state machine, D4)", () => {
  it("draft: Start + Cancel — never Approve (D4 ordering)", () => {
    expect(legalActions("draft", 0, STEPS)).toEqual(["start", "cancel"]);
    expect(legalActions("draft", 0, STEPS)).not.toContain("approve");
  });

  it("canary at first step: approve, pause, rollback", () => {
    expect(legalActions("canary", 0, STEPS)).toEqual(["approve", "pause", "rollback"]);
  });

  it("ramp mid-plan: approve, pause, rollback", () => {
    expect(legalActions("ramp", 1, STEPS)).toEqual(["approve", "pause", "rollback"]);
  });

  it("ramp at last step hides approve (server says: finalize instead)", () => {
    expect(legalActions("ramp", 3, STEPS)).toEqual(["pause", "rollback"]);
  });

  it("full: finalize, pause, rollback — no approve, no start", () => {
    const actions = legalActions("full", 3, STEPS);
    expect(actions).toEqual(["finalize", "pause", "rollback"]);
    expect(actions).not.toContain("approve");
  });

  it("paused: resume and rollback only", () => {
    expect(legalActions("paused", 1, STEPS)).toEqual(["resume", "rollback"]);
  });

  it("rolled_back: resolve only — no restart without a new rollout", () => {
    expect(legalActions("rolled_back", 0, STEPS)).toEqual(["resolve"]);
  });

  it("done: nothing", () => {
    expect(legalActions("done", 3, STEPS)).toEqual([]);
  });
});

describe("needsConfirm (D4: exposure-increasing actions confirm)", () => {
  it("start/approve/finalize/resume/rollback confirm; pause does not", () => {
    expect(needsConfirm("start")).toBe(true);
    expect(needsConfirm("approve")).toBe(true);
    expect(needsConfirm("finalize")).toBe(true);
    expect(needsConfirm("resume")).toBe(true);
    expect(needsConfirm("rollback")).toBe(true);
    expect(needsConfirm("resolve")).toBe(true);
    expect(needsConfirm("cancel")).toBe(true);
    expect(needsConfirm("pause")).toBe(false);
  });
});

describe("confirmCopy (exact before → after numbers)", () => {
  it("approve states the exact traffic change", () => {
    const copy = confirmCopy("approve", rollout({ state: "canary", stepIndex: 0 }), "Development");
    expect(copy.what).toBe('"candidate" goes from 5% to 25% of Development traffic.');
    expect(copy.button).toBe("Approve 25%");
  });

  it("approve at 50% points at 100%", () => {
    const copy = confirmCopy("approve", rollout({ state: "ramp", stepIndex: 2, currentWeight: 50 }), "Production");
    expect(copy.what).toBe('"candidate" goes from 50% to 100% of Production traffic.');
  });

  it("start states 0% to the first step", () => {
    const copy = confirmCopy("start", rollout({ state: "draft", currentWeight: 0 }), "Development");
    expect(copy.what).toBe('"candidate" goes from 0% to 5% of Development traffic.');
  });

  it("rollback is one click, destructive-styled, and says 0%", () => {
    const copy = confirmCopy("rollback", rollout({ state: "ramp", stepIndex: 1, currentWeight: 25 }), "Development");
    expect(copy.what).toContain("drops to 0% of Development traffic immediately");
    expect(copy.what).toContain("marked unhealthy in Flagsmith");
    expect(copy.danger).toBe(true);
  });

  it("finalize says the candidate becomes the control for 100% of traffic", () => {
    const copy = confirmCopy("finalize", rollout({ state: "full", stepIndex: 3, currentWeight: 100 }), "Development");
    expect(copy.what).toContain("becomes the control value");
    expect(copy.what).toContain("100% of traffic");
  });

  it("experiment rollback mentions completing with control", () => {
    const copy = confirmCopy(
      "rollback",
      rollout({ mode: "experiment", experimentId: 7, state: "full", steps: [50], currentWeight: 50 }),
      "Development",
    );
    expect(copy.what).toContain("experiment completes with control");
  });

  it("resolve states it marks Feature Health healthy", () => {
    const copy = confirmCopy("resolve", rollout({ state: "rolled_back", currentWeight: 0 }), "Development");
    expect(copy.title).toBe("Resolve incident?");
    expect(copy.what).toContain("marked healthy again in Flagsmith");
    expect(copy.fine).toContain("Marks the incident resolved and Flagsmith Feature Health healthy");
  });

  it("cancel abandons a draft with no traffic change", () => {
    const copy = confirmCopy("cancel", rollout({ state: "draft", currentWeight: 0 }), "Development");
    expect(copy.what).toContain("no traffic changes");
    expect(copy.danger).toBe(true);
  });
});
