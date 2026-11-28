import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Evaluation, Rollout, VariantWithStats } from "../api";
import { RolloutControls } from "../components/RolloutControls";
import { VariantCompare } from "../components/VariantCompare";
import { VerdictPanel } from "../components/VerdictPanel";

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

describe("RolloutControls — buttons shown per state (D4)", () => {
  const base = {
    environment: "Development",
    actor: "sudhi",
    busy: false,
    onAction: async () => {},
  };

  it("draft shows Start and not Approve", () => {
    render(<RolloutControls {...base} rollout={rollout({ state: "draft", currentWeight: 0 })} />);
    expect(screen.getByTestId("action-start")).toBeTruthy();
    expect(screen.queryByTestId("action-approve")).toBeNull();
    expect(screen.queryByTestId("action-rollback")).toBeNull();
  });

  it("canary shows Approve with the next step %, Pause, Roll back", () => {
    render(<RolloutControls {...base} rollout={rollout({ state: "canary" })} />);
    expect(screen.getByTestId("action-approve").textContent).toBe("Approve 25%");
    expect(screen.getByTestId("action-pause")).toBeTruthy();
    expect(screen.getByTestId("action-rollback")).toBeTruthy();
    expect(screen.queryByTestId("action-start")).toBeNull();
    expect(screen.queryByTestId("action-finalize")).toBeNull();
  });

  it("full shows Finalize, not Approve", () => {
    render(
      <RolloutControls {...base} rollout={rollout({ state: "full", stepIndex: 3, currentWeight: 100 })} />,
    );
    expect(screen.getByTestId("action-finalize")).toBeTruthy();
    expect(screen.queryByTestId("action-approve")).toBeNull();
  });

  it("rolled_back shows Resolve only, plus the incident note", () => {
    render(
      <RolloutControls {...base} rollout={rollout({ state: "rolled_back", currentWeight: 0 })} />,
    );
    expect(screen.getByTestId("action-resolve")).toBeTruthy();
    expect(screen.queryByTestId("action-rollback")).toBeNull();
    expect(screen.queryByTestId("action-approve")).toBeNull();
    expect(screen.getByTestId("incident-note").textContent).toContain(
      "resolve the incident to start a new rollout",
    );
  });

  it("resolve opens a confirm dialog naming Feature Health", () => {
    render(
      <RolloutControls {...base} rollout={rollout({ state: "rolled_back", currentWeight: 0 })} />,
    );
    fireEvent.click(screen.getByTestId("action-resolve"));
    const dlg = document.querySelector("dialog");
    expect(dlg?.open).toBe(true);
    expect(dlg?.textContent).toContain("marked healthy again in Flagsmith");
  });

  it("all actions disabled while a pendingAction is being retried", () => {
    render(
      <RolloutControls {...base} rollout={rollout({ state: "canary", pendingAction: "set_weight" })} />,
    );
    expect((screen.getByTestId("action-approve") as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("RolloutControls — approve confirm dialog", () => {
  it("states exactly what will change with numbers and the actor", () => {
    render(
      <RolloutControls
        environment="Development"
        actor="sudhi"
        busy={false}
        onAction={async () => {}}
        rollout={rollout({ state: "canary" })}
      />,
    );
    fireEvent.click(screen.getByTestId("action-approve"));
    const dlg = document.querySelector("dialog");
    expect(dlg?.open).toBe(true);
    expect(dlg?.textContent).toContain('"candidate" goes from 5% to 25% of Development traffic.');
    expect(dlg?.textContent).toContain("Recorded actor: sudhi");
  });

  it("pause does not confirm — it only makes things safer", () => {
    let called: string | null = null;
    render(
      <RolloutControls
        environment="Development"
        actor="sudhi"
        busy={false}
        onAction={async (a) => {
          called = a;
        }}
        rollout={rollout({ state: "canary" })}
      />,
    );
    fireEvent.click(screen.getByTestId("action-pause"));
    expect(called).toBe("pause");
    expect(document.querySelector("dialog")?.open).toBeFalsy();
  });
});

describe("VerdictPanel — reasons rendered verbatim with numbers", () => {
  it("renders every reason line as-is", () => {
    const evaluation: Evaluation = {
      verdict: "breach",
      reasons: [
        {
          rule: "quality",
          message: "quality 0.45 vs 0.88, threshold −0.10",
          controlValue: 0.88,
          candidateValue: 0.45,
          threshold: 0.1,
        },
        {
          rule: "cost",
          message: "cost $0.0006 vs $0.0004, threshold ×1.3",
          controlValue: 0.0004,
          candidateValue: 0.0006,
          threshold: 1.3,
        },
      ],
    };
    render(<VerdictPanel evaluation={evaluation} />);
    const reasons = screen.getAllByTestId("verdict-reason").map((el) => el.textContent);
    expect(reasons).toEqual([
      "quality 0.45 vs 0.88, threshold −0.10",
      "cost $0.0006 vs $0.0004, threshold ×1.3",
    ]);
    expect(screen.getByTestId("verdict-breach")).toBeTruthy();
  });

  it("insufficient_data shows min-runs progress", () => {
    const evaluation: Evaluation = {
      verdict: "insufficient_data",
      reasons: [
        {
          rule: "min_runs",
          message: "candidate has 12/30 runs in window",
          controlValue: 120,
          candidateValue: 12,
          threshold: 30,
        },
      ],
    };
    render(<VerdictPanel evaluation={evaluation} />);
    expect(screen.getByTestId("verdict-insufficient_data").textContent).toContain(
      "candidate has 12/30 runs in window",
    );
  });

  it("healthy renders the all-clear", () => {
    render(<VerdictPanel evaluation={{ verdict: "healthy", reasons: [] }} />);
    expect(screen.getByTestId("verdict-healthy").textContent).toContain("Healthy");
  });

  it("null evaluation (no active rollout) renders its own state", () => {
    render(<VerdictPanel evaluation={null} />);
    expect(screen.getByTestId("verdict-none")).toBeTruthy();
  });

  it("at-rollback labels the verdict with evaluatedAt", () => {
    const evaluation: Evaluation = {
      verdict: "breach",
      evaluatedAt: "2026-11-27T14:57:21.000Z",
      reasons: [
        {
          rule: "quality",
          message: "quality 0.45 vs 0.90, threshold −0.10",
          controlValue: 0.9,
          candidateValue: 0.45,
          threshold: 0.1,
        },
      ],
    };
    render(<VerdictPanel evaluation={evaluation} atRollback />);
    const label = screen.getByTestId("verdict-at-rollback");
    expect(label.textContent).toContain("Rolled-back candidate");
    expect(label.textContent).toContain("evaluated");
    expect(screen.getByTestId("verdict-breach")).toBeTruthy();
  });
});

describe("VariantCompare — delta colouring on the candidate card", () => {
  function variant(key: string, weight: number, meanScore: number | null): VariantWithStats {
    return {
      key,
      optionId: key === "control" ? null : 4,
      weight,
      value: {
        ok: true,
        value: {
          reins: 1,
          variant: key,
          model: "m",
          prompt: `${key}@1`,
          params: {},
        },
      },
      rawValue: "{}",
      stats: {
        runs: 100,
        scoredRuns: 100,
        meanScore,
        errorRate: 0,
        p95LatencyMs: 400,
        meanCostUsd: 0.0004,
      },
    };
  }

  it("breached quality marks the delta and the candidate card", () => {
    render(
      <VariantCompare
        variants={[variant("control", 95, 0.88), variant("candidate", 5, 0.45)]}
        rollout={rollout()}
      />,
    );
    expect(screen.getAllByTestId("delta-breached").length).toBeGreaterThan(0);
    expect(screen.getByTestId("candidate-card").className).toContain("breached");
    expect(screen.getByText("limit −0.10")).toBeTruthy();
  });

  it("healthy candidate shows within deltas and no breach styling", () => {
    render(
      <VariantCompare
        variants={[variant("control", 95, 0.88), variant("candidate", 5, 0.86)]}
        rollout={rollout()}
      />,
    );
    expect(screen.getAllByTestId("delta-within").length).toBeGreaterThan(0);
    expect(screen.getByTestId("candidate-card").className).not.toContain("breached");
  });

  it("no active rollout: every variant is shown separately (no candidate framing)", () => {
    render(
      <VariantCompare
        variants={[
          variant("control", 100, 0.88),
          variant("candidate", 0, 0.5),
          variant("concise", 0, 0.9),
        ]}
        rollout={null}
      />,
    );
    // All three variants get their own card — non-control variants are not lumped together.
    expect(screen.getByTestId("variant-card-control")).toBeTruthy();
    expect(screen.getByTestId("variant-card-candidate")).toBeTruthy();
    expect(screen.getByTestId("variant-card-concise")).toBeTruthy();
    expect(screen.queryByTestId("candidate-card")).toBeNull(); // candidate framing only with a rollout
    expect(screen.queryByText(/no candidate/)).toBeNull();
  });
});
