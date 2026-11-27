import { describe, expect, it } from "vitest";
import { DEFAULT_THRESHOLDS, type VariantStats } from "../api";
import {
  costDelta,
  errorRateDelta,
  latencyDelta,
  overallStatus,
  qualityDelta,
} from "../lib/guardrail";

const T = DEFAULT_THRESHOLDS;

function stats(over: Partial<VariantStats> = {}): VariantStats {
  return {
    runs: 100,
    scoredRuns: 100,
    meanScore: 0.88,
    errorRate: 0,
    p95LatencyMs: 400,
    meanCostUsd: 0.0004,
    ...over,
  };
}

describe("qualityDelta (breach: candidate < control − qualityDrop)", () => {
  it("within when the candidate matches the control", () => {
    const d = qualityDelta(stats(), stats({ meanScore: 0.87 }), T);
    expect(d.status).toBe("within");
    expect(d.label).toBe("−0.010");
  });

  it("within when the candidate is better (positive delta)", () => {
    expect(qualityDelta(stats(), stats({ meanScore: 0.93 }), T).status).toBe("within");
    expect(qualityDelta(stats(), stats({ meanScore: 0.93 }), T).label).toBe("+0.050");
  });

  it("approaching when more than half the allowed drop is consumed", () => {
    // allowed drop 0.10; −0.06 is past the halfway mark (−0.05)
    expect(qualityDelta(stats(), stats({ meanScore: 0.82 }), T).status).toBe("approaching");
  });

  it("breached beyond the threshold", () => {
    const d = qualityDelta(stats(), stats({ meanScore: 0.45 }), T);
    expect(d.status).toBe("breached");
    expect(d.thresholdLabel).toBe("limit −0.10");
  });

  it("exactly at the threshold is NOT breached (inclusive-safe, matches server)", () => {
    expect(qualityDelta(stats(), stats({ meanScore: 0.78 }), T).status).toBe("approaching");
  });

  it("na when either side lacks scored runs", () => {
    expect(qualityDelta(stats({ meanScore: null }), stats(), T).status).toBe("na");
    expect(qualityDelta(stats(), stats({ meanScore: null }), T).status).toBe("na");
  });
});

describe("errorRateDelta (breach: candidate > control + increase)", () => {
  it("within at parity", () => {
    const d = errorRateDelta(stats({ errorRate: 0.01 }), stats({ errorRate: 0.01 }), T);
    expect(d.status).toBe("within");
    expect(d.label).toBe("±0.0 pts");
  });

  it("approaching past half the allowance (+2.5 pts of 5)", () => {
    expect(errorRateDelta(stats({ errorRate: 0 }), stats({ errorRate: 0.03 }), T).status).toBe(
      "approaching",
    );
  });

  it("breached beyond +5 pts", () => {
    const d = errorRateDelta(stats({ errorRate: 0.01 }), stats({ errorRate: 0.09 }), T);
    expect(d.status).toBe("breached");
    expect(d.label).toBe("+8.0 pts");
  });
});

describe("latencyDelta (breach: candidate p95 > control × multiplier)", () => {
  it("within under the multiplier", () => {
    const d = latencyDelta(stats(), stats({ p95LatencyMs: 440 }), T);
    expect(d.status).toBe("within");
    expect(d.label).toBe("×1.10");
  });

  it("approaching past half the allowed ratio (×1.25 of ×1.5)", () => {
    expect(latencyDelta(stats(), stats({ p95LatencyMs: 540 }), T).status).toBe("approaching");
  });

  it("breached over the multiplier", () => {
    expect(latencyDelta(stats(), stats({ p95LatencyMs: 700 }), T).status).toBe("breached");
  });

  it("exactly at the multiplier is NOT breached", () => {
    expect(latencyDelta(stats(), stats({ p95LatencyMs: 600 }), T).status).toBe("approaching");
  });

  it("na with no runs", () => {
    expect(latencyDelta(stats({ runs: 0 }), stats(), T).status).toBe("na");
  });
});

describe("costDelta (breach: candidate > control × multiplier)", () => {
  it("within when cheaper", () => {
    expect(costDelta(stats(), stats({ meanCostUsd: 0.0003 }), T).status).toBe("within");
  });

  it("approaching past half the allowed ratio (×1.15 of ×1.3)", () => {
    expect(costDelta(stats(), stats({ meanCostUsd: 0.00048 }), T).status).toBe("approaching");
  });

  it("breached over the multiplier", () => {
    expect(costDelta(stats(), stats({ meanCostUsd: 0.0006 }), T).status).toBe("breached");
  });

  it("na when cost is unreported", () => {
    expect(costDelta(stats({ meanCostUsd: null }), stats(), T).status).toBe("na");
  });
});

describe("improvements never look like warnings (D10: cheaper/faster is good)", () => {
  it("lower cost renders within, labelled as a fraction of control", () => {
    const d = costDelta(stats(), stats({ meanCostUsd: 0.0001 }), T); // ×0.25
    expect(d.status).toBe("within");
    expect(d.label).toBe("×0.25");
  });

  it("lower p95 renders within", () => {
    const d = latencyDelta(stats(), stats({ p95LatencyMs: 262 }), T); // ×0.66
    expect(d.status).toBe("within");
    expect(d.label).toBe("×0.66");
  });

  it("lower error rate renders within with a negative pts delta", () => {
    const d = errorRateDelta(stats({ errorRate: 0.02 }), stats({ errorRate: 0 }), T);
    expect(d.status).toBe("within");
    expect(d.label).toBe("−2.0 pts");
  });

  it("higher quality renders within with a positive delta", () => {
    const d = qualityDelta(stats(), stats({ meanScore: 0.95 }), T);
    expect(d.status).toBe("within");
    expect(d.label).toBe("+0.070");
  });

  it("the D10 story: cheaper ×0.25, faster ×0.66, errors 0 — only quality breaches", () => {
    const control = stats();
    const candidate = stats({ meanScore: 0.45, p95LatencyMs: 262, meanCostUsd: 0.0001 });
    expect(qualityDelta(control, candidate, T).status).toBe("breached");
    expect(latencyDelta(control, candidate, T).status).toBe("within");
    expect(costDelta(control, candidate, T).status).toBe("within");
    expect(errorRateDelta(control, candidate, T).status).toBe("within");
  });
});

describe("overallStatus", () => {
  it("picks the worst rule and ignores na", () => {
    const q = qualityDelta(stats(), stats({ meanScore: 0.45 }), T); // breached
    const e = errorRateDelta(stats(), stats(), T); // within
    const l = latencyDelta(stats(), stats(), T); // within
    const c = costDelta(stats({ meanCostUsd: null }), stats(), T); // na
    expect(overallStatus([q, e, l, c])).toBe("breached");
  });

  it("all-within maps na-only to within for card colouring", () => {
    const c = costDelta(stats({ meanCostUsd: null }), stats({ meanCostUsd: null }), T);
    expect(overallStatus([c])).toBe("within");
  });
});
