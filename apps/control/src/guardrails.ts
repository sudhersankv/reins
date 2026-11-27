/**
 * Pure guardrail evaluation (SPEC §5.3). Compares a candidate variant against the control
 * over a sliding window and decides: not enough data, healthy, or breach — with the exact
 * numbers that caused every breach reason. No I/O; exhaustively unit-tested.
 */

/** Aggregated stats for one variant over the evaluation window. */
export interface VariantStats {
  /** Total runs (scored or not, errored or not). */
  runs: number;
  /** Runs with a non-null quality score. */
  scoredRuns: number;
  /** Mean quality score over scored runs; null when nothing was scored. */
  meanScore: number | null;
  /** Fraction of runs that errored, 0..1. */
  errorRate: number;
  /** 95th-percentile latency in ms (0 when no runs). */
  p95LatencyMs: number;
  /** Mean cost in USD over runs that reported cost; null when none did. */
  meanCostUsd: number | null;
}

/** Configurable guardrail thresholds (defaults from SPEC §5.3). */
export interface GuardrailThresholds {
  /** Breach when candidate mean score < control mean − qualityDrop. */
  qualityDrop: number;
  /** Breach when candidate error rate > control + errorRateIncrease (fraction points). */
  errorRateIncrease: number;
  /** Breach when candidate p95 > control p95 × latencyMultiplier. */
  latencyMultiplier: number;
  /** Breach when candidate mean cost > control mean × costMultiplier. */
  costMultiplier: number;
  /** Minimum total runs per variant before anything is judged. */
  minRuns: number;
  /** Minimum scored runs per variant before the quality rule is judged. */
  minScoredRuns: number;
}

export const DEFAULT_THRESHOLDS: GuardrailThresholds = {
  qualityDrop: 0.1,
  errorRateIncrease: 0.05,
  latencyMultiplier: 1.5,
  costMultiplier: 1.3,
  minRuns: 30,
  minScoredRuns: 30,
};

export type GuardrailRule = "quality" | "error_rate" | "latency" | "cost" | "min_runs";

export interface Reason {
  rule: GuardrailRule;
  /** Human-readable line carrying the numbers, e.g. "quality 0.52 vs 0.88, threshold −0.10". */
  message: string;
  controlValue: number;
  candidateValue: number;
  threshold: number;
}

export type GuardrailVerdict = "insufficient_data" | "healthy" | "breach";

export interface Evaluation {
  verdict: GuardrailVerdict;
  reasons: Reason[];
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * Judge candidate against control. Rules:
 * - Not enough total runs on either variant → insufficient_data (nothing else is judged).
 * - Quality is judged only when both variants have ≥ minScoredRuns scored runs (and both
 *   mean scores are known); otherwise it is silently skipped, never a breach.
 * - Cost is judged only when both variants reported a mean cost.
 * - Boundaries are inclusive-safe: exactly at the threshold is NOT a breach.
 */
export function evaluate(
  control: VariantStats,
  candidate: VariantStats,
  thresholds: GuardrailThresholds = DEFAULT_THRESHOLDS,
): Evaluation {
  if (control.runs < thresholds.minRuns || candidate.runs < thresholds.minRuns) {
    const reasons: Reason[] = [];
    if (control.runs < thresholds.minRuns) {
      reasons.push({
        rule: "min_runs",
        message: `control has ${control.runs}/${thresholds.minRuns} runs in window`,
        controlValue: control.runs,
        candidateValue: candidate.runs,
        threshold: thresholds.minRuns,
      });
    }
    if (candidate.runs < thresholds.minRuns) {
      reasons.push({
        rule: "min_runs",
        message: `candidate has ${candidate.runs}/${thresholds.minRuns} runs in window`,
        controlValue: control.runs,
        candidateValue: candidate.runs,
        threshold: thresholds.minRuns,
      });
    }
    return { verdict: "insufficient_data", reasons };
  }

  const reasons: Reason[] = [];

  // Quality: only on scored runs, and only when both variants cleared the scored-runs bar.
  if (
    control.meanScore !== null &&
    candidate.meanScore !== null &&
    control.scoredRuns >= thresholds.minScoredRuns &&
    candidate.scoredRuns >= thresholds.minScoredRuns
  ) {
    if (candidate.meanScore < control.meanScore - thresholds.qualityDrop) {
      reasons.push({
        rule: "quality",
        message: `quality ${round3(candidate.meanScore)} vs ${round3(control.meanScore)}, threshold −${thresholds.qualityDrop.toFixed(2)}`,
        controlValue: control.meanScore,
        candidateValue: candidate.meanScore,
        threshold: thresholds.qualityDrop,
      });
    }
  }

  // Error rate.
  if (candidate.errorRate > control.errorRate + thresholds.errorRateIncrease) {
    reasons.push({
      rule: "error_rate",
      message: `error rate ${(candidate.errorRate * 100).toFixed(1)}% vs ${(control.errorRate * 100).toFixed(1)}%, threshold +${(thresholds.errorRateIncrease * 100).toFixed(0)} pts`,
      controlValue: control.errorRate,
      candidateValue: candidate.errorRate,
      threshold: thresholds.errorRateIncrease,
    });
  }

  // p95 latency.
  if (candidate.p95LatencyMs > control.p95LatencyMs * thresholds.latencyMultiplier) {
    reasons.push({
      rule: "latency",
      message: `p95 latency ${Math.round(candidate.p95LatencyMs)}ms vs ${Math.round(control.p95LatencyMs)}ms, threshold ×${thresholds.latencyMultiplier}`,
      controlValue: control.p95LatencyMs,
      candidateValue: candidate.p95LatencyMs,
      threshold: thresholds.latencyMultiplier,
    });
  }

  // Cost: only when both variants reported cost.
  if (control.meanCostUsd !== null && candidate.meanCostUsd !== null) {
    if (candidate.meanCostUsd > control.meanCostUsd * thresholds.costMultiplier) {
      reasons.push({
        rule: "cost",
        message: `cost $${candidate.meanCostUsd.toFixed(6)} vs $${control.meanCostUsd.toFixed(6)}, threshold ×${thresholds.costMultiplier}`,
        controlValue: control.meanCostUsd,
        candidateValue: candidate.meanCostUsd,
        threshold: thresholds.costMultiplier,
      });
    }
  }

  return { verdict: reasons.length > 0 ? "breach" : "healthy", reasons };
}

/** Convenience: empty stats for a variant that has no runs in the window. */
export function emptyStats(): VariantStats {
  return { runs: 0, scoredRuns: 0, meanScore: null, errorRate: 0, p95LatencyMs: 0, meanCostUsd: null };
}
