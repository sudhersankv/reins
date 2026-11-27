import { describe, expect, it } from "vitest";
import {
  DEFAULT_THRESHOLDS,
  emptyStats,
  evaluate,
  type GuardrailThresholds,
  type VariantStats,
} from "../src/guardrails.js";

const T: GuardrailThresholds = { ...DEFAULT_THRESHOLDS };

function stats(overrides: Partial<VariantStats> = {}): VariantStats {
  return {
    runs: 100,
    scoredRuns: 100,
    meanScore: 0.8,
    errorRate: 0.02,
    p95LatencyMs: 400,
    meanCostUsd: 0.001,
    ...overrides,
  };
}

describe("evaluate — insufficient data", () => {
  it("returns insufficient_data when control has too few runs", () => {
    const r = evaluate(stats({ runs: 29 }), stats(), T);
    expect(r.verdict).toBe("insufficient_data");
    expect(r.reasons).toHaveLength(1);
    expect(r.reasons[0]!.rule).toBe("min_runs");
    expect(r.reasons[0]!.message).toContain("control has 29/30 runs");
  });

  it("returns insufficient_data when candidate has too few runs", () => {
    const r = evaluate(stats(), stats({ runs: 0 }), T);
    expect(r.verdict).toBe("insufficient_data");
    expect(r.reasons[0]!.message).toContain("candidate has 0/30 runs");
  });

  it("flags both variants when both lack runs", () => {
    const r = evaluate(stats({ runs: 1 }), stats({ runs: 2 }), T);
    expect(r.verdict).toBe("insufficient_data");
    expect(r.reasons).toHaveLength(2);
  });

  it("does not judge other rules when runs are insufficient", () => {
    const r = evaluate(stats(), stats({ runs: 10, errorRate: 1 }), T);
    expect(r.verdict).toBe("insufficient_data");
    expect(r.reasons.every((x) => x.rule === "min_runs")).toBe(true);
  });

  it("emptyStats yields insufficient_data", () => {
    expect(evaluate(emptyStats(), emptyStats(), T).verdict).toBe("insufficient_data");
  });
});

describe("evaluate — quality rule", () => {
  it("breaches when candidate quality is more than qualityDrop below control", () => {
    const r = evaluate(stats({ meanScore: 0.88 }), stats({ meanScore: 0.52 }), T);
    expect(r.verdict).toBe("breach");
    expect(r.reasons[0]!.rule).toBe("quality");
    expect(r.reasons[0]!.message).toBe("quality 0.52 vs 0.88, threshold −0.10");
  });

  it("is healthy exactly at the threshold boundary", () => {
    // 0.88 - 0.78 = 0.10 → NOT a breach (rule is strictly less than mean − drop)
    const r = evaluate(stats({ meanScore: 0.88 }), stats({ meanScore: 0.78 }), T);
    expect(r.verdict).toBe("healthy");
  });

  it("breaches one epsilon past the boundary", () => {
    const r = evaluate(stats({ meanScore: 0.88 }), stats({ meanScore: 0.779 }), T);
    expect(r.verdict).toBe("breach");
  });

  it("is healthy when candidate beats control", () => {
    const r = evaluate(stats({ meanScore: 0.5 }), stats({ meanScore: 0.95 }), T);
    expect(r.verdict).toBe("healthy");
  });

  it("skips quality when the candidate has too few scored runs (still judges others)", () => {
    const r = evaluate(
      stats({ meanScore: 0.9 }),
      stats({ meanScore: 0.1, scoredRuns: 29 }),
      T,
    );
    expect(r.verdict).toBe("healthy");
  });

  it("skips quality when the control has too few scored runs", () => {
    const r = evaluate(
      stats({ meanScore: 0.9, scoredRuns: 10 }),
      stats({ meanScore: 0.1 }),
      T,
    );
    expect(r.verdict).toBe("healthy");
  });

  it("skips quality when scores are null", () => {
    const r = evaluate(
      stats({ meanScore: null, scoredRuns: 0 }),
      stats({ meanScore: null, scoredRuns: 0 }),
      T,
    );
    expect(r.verdict).toBe("healthy");
  });
});

describe("evaluate — error rate rule", () => {
  it("breaches when error rate exceeds control + 5 pts", () => {
    const r = evaluate(stats({ errorRate: 0.02 }), stats({ errorRate: 0.09 }), T);
    expect(r.verdict).toBe("breach");
    expect(r.reasons[0]!.rule).toBe("error_rate");
    expect(r.reasons[0]!.message).toBe("error rate 9.0% vs 2.0%, threshold +5 pts");
  });

  it("is healthy exactly at +5 pts", () => {
    const r = evaluate(stats({ errorRate: 0.02 }), stats({ errorRate: 0.07 }), T);
    expect(r.verdict).toBe("healthy");
  });

  it("is healthy when candidate error rate is lower", () => {
    const r = evaluate(stats({ errorRate: 0.1 }), stats({ errorRate: 0 }), T);
    expect(r.verdict).toBe("healthy");
  });
});

describe("evaluate — latency rule", () => {
  it("breaches when candidate p95 > control p95 × 1.5", () => {
    const r = evaluate(stats({ p95LatencyMs: 400 }), stats({ p95LatencyMs: 700 }), T);
    expect(r.verdict).toBe("breach");
    expect(r.reasons[0]!.rule).toBe("latency");
    expect(r.reasons[0]!.message).toBe("p95 latency 700ms vs 400ms, threshold ×1.5");
  });

  it("is healthy exactly at the multiplier boundary", () => {
    const r = evaluate(stats({ p95LatencyMs: 400 }), stats({ p95LatencyMs: 600 }), T);
    expect(r.verdict).toBe("healthy");
  });

  it("breaches just past the boundary", () => {
    const r = evaluate(stats({ p95LatencyMs: 400 }), stats({ p95LatencyMs: 601 }), T);
    expect(r.verdict).toBe("breach");
  });
});

describe("evaluate — cost rule", () => {
  it("breaches when candidate cost > control cost × 1.3", () => {
    const r = evaluate(stats({ meanCostUsd: 0.001 }), stats({ meanCostUsd: 0.002 }), T);
    expect(r.verdict).toBe("breach");
    expect(r.reasons[0]!.rule).toBe("cost");
  });

  it("is healthy exactly at ×1.3", () => {
    const r = evaluate(stats({ meanCostUsd: 0.001 }), stats({ meanCostUsd: 0.0013 }), T);
    expect(r.verdict).toBe("healthy");
  });

  it("skips cost when either variant did not report cost", () => {
    expect(evaluate(stats({ meanCostUsd: null }), stats({ meanCostUsd: 99 }), T).verdict).toBe(
      "healthy",
    );
    expect(evaluate(stats({ meanCostUsd: 0.001 }), stats({ meanCostUsd: null }), T).verdict).toBe(
      "healthy",
    );
  });
});

describe("evaluate — multiple simultaneous breaches", () => {
  it("reports every breached rule with numbers", () => {
    const r = evaluate(
      stats({ meanScore: 0.9, errorRate: 0.01, p95LatencyMs: 300, meanCostUsd: 0.001 }),
      stats({ meanScore: 0.4, errorRate: 0.5, p95LatencyMs: 900, meanCostUsd: 0.01 }),
      T,
    );
    expect(r.verdict).toBe("breach");
    expect(r.reasons.map((x) => x.rule)).toEqual(["quality", "error_rate", "latency", "cost"]);
  });

  it("respects custom thresholds", () => {
    const custom: GuardrailThresholds = { ...T, qualityDrop: 0.5 };
    const r = evaluate(stats({ meanScore: 0.88 }), stats({ meanScore: 0.52 }), custom);
    expect(r.verdict).toBe("healthy");
  });

  it("respects custom minRuns", () => {
    const custom: GuardrailThresholds = { ...T, minRuns: 5, minScoredRuns: 5 };
    const r = evaluate(
      stats({ runs: 6, scoredRuns: 6 }),
      stats({ runs: 6, scoredRuns: 6 }),
      custom,
    );
    expect(r.verdict).toBe("healthy");
  });
});
