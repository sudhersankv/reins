import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Rollout, VariantWithStats } from "../api";
import { NewRolloutForm, RolloutControls } from "../components/RolloutControls";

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
    steps: [5, 25, 50, 100],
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

function variant(key: string): VariantWithStats {
  return {
    key,
    optionId: key === "control" ? null : 4,
    weight: key === "control" ? 95 : 5,
    value: {
      ok: true,
      value: { reins: 1, variant: key, model: "m", prompt: `${key}@1`, params: {} },
    },
    rawValue: "{}",
    stats: {
      runs: 100,
      scoredRuns: 100,
      meanScore: 0.9,
      errorRate: 0,
      p95LatencyMs: 400,
      meanCostUsd: 0.0004,
    },
  };
}

describe("viewer session (read-only demo access)", () => {
  const base = {
    environment: "Development",
    actor: "judge",
    busy: false,
    onAction: async () => {},
  };

  it("readOnly disables every rollout action with the tooltip", () => {
    render(<RolloutControls {...base} readOnly rollout={rollout()} />);
    for (const id of ["action-approve", "action-pause", "action-rollback"]) {
      const btn = screen.getByTestId(id) as HTMLButtonElement;
      expect(btn.disabled, id).toBe(true);
      expect(btn.title, id).toBe("read-only access");
    }
  });

  it("readOnly disables the resolve action too (a mutation)", () => {
    render(
      <RolloutControls {...base} readOnly rollout={rollout({ state: "rolled_back", currentWeight: 0 })} />,
    );
    const btn = screen.getByTestId("action-resolve") as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(btn.title).toBe("read-only access");
  });

  it("readOnly disables creating a new rollout/experiment", () => {
    render(
      <NewRolloutForm
        feature="ai_guard_demo"
        environment="Development"
        variants={[variant("control"), variant("candidate")]}
        busy={false}
        onCreate={async () => {}}
        readOnly
      />,
    );
    const submit = screen.getByRole("button", { name: /create/i }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    expect(submit.title).toBe("read-only access");
  });

  it("without readOnly the buttons stay enabled (no regression)", () => {
    render(<RolloutControls {...base} rollout={rollout()} />);
    expect((screen.getByTestId("action-approve") as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByTestId("action-approve") as HTMLButtonElement).title).toBe("");
  });
});
