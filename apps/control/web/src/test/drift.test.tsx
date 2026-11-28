import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { AuditEntry, Rollout } from "../api";
import { auditLabel, AuditTrail } from "../components/AuditTrail";
import { RolloutControls } from "../components/RolloutControls";

function rollout(over: Partial<Rollout> = {}): Rollout {
  return {
    id: "r-1",
    feature: "ai_drift_demo",
    environment: "Development",
    candidateKey: "candidate",
    mode: "rollout",
    experimentId: null,
    state: "paused",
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

const base = {
  environment: "Development",
  actor: "ada",
  busy: false,
  onAction: async () => {},
};

describe("drift pause banner", () => {
  it("shows the outside-change diff and the resume hint", () => {
    render(
      <RolloutControls
        {...base}
        rollout={rollout()}
        driftDiffs={["candidate weight 5% → 40%", "flag enabled → disabled"]}
      />,
    );
    const banner = screen.getByTestId("drift-banner");
    expect(banner.textContent).toContain("Changed outside Reins — paused.");
    expect(banner.textContent).toContain("candidate weight 5% → 40%");
    expect(banner.textContent).toContain("flag enabled → disabled");
    expect(banner.textContent).toContain("Resume accepts the current Flagsmith state");
    // Resume is the way forward.
    expect(screen.getByTestId("action-resume")).toBeTruthy();
  });

  it("plain paused (no drift) shows the generic banner", () => {
    render(<RolloutControls {...base} rollout={rollout()} />);
    const banner = screen.getByTestId("drift-banner");
    expect(banner.textContent).toContain("Paused");
    expect(banner.textContent).not.toContain("Changed outside Reins");
  });

  it("no banner in other states", () => {
    render(<RolloutControls {...base} rollout={rollout({ state: "canary" })} />);
    expect(screen.queryByTestId("drift-banner")).toBeNull();
  });
});

describe("audit trail drift entries", () => {
  it("drift_detected gets the friendly label and renders the diff", () => {
    expect(auditLabel("drift_detected", "system")).toBe("Changed outside Reins — paused");
    expect(auditLabel("drift_accepted", "grace")).toBe("Outside changes accepted — resumed");
    const audit: AuditEntry[] = [
      {
        id: 1,
        rolloutId: "r-1",
        feature: "ai_drift_demo",
        environment: "Development",
        ts: "2026-11-27T12:00:00.000Z",
        actor: "system",
        action: "drift_detected",
        details: { diffs: ["candidate weight 5% → 40%"] },
      },
    ];
    render(<AuditTrail audit={audit} />);
    expect(screen.getByText("Changed outside Reins — paused")).toBeTruthy();
    expect(screen.getByText("candidate weight 5% → 40%")).toBeTruthy();
  });
});
