/**
 * Pure guardrail presentation logic — the delta-colouring rule behind the
 * variant comparison panel. Mirrors the server's breach rules (SPEC §5.3,
 * apps/control/src/guardrails.ts) so the console colours exactly what the
 * guard judges. "approaching" means the candidate has consumed more than half
 * of the allowed distance toward the breach boundary.
 */

import type { GuardrailThresholds, VariantStats } from "../api";

export type DeltaStatus = "within" | "approaching" | "breached" | "na";

export interface MetricDelta {
  /** Machine status for colouring. */
  status: DeltaStatus;
  /** Preformatted candidate-vs-control delta, e.g. "−0.030" or "+12.5%". */
  label: string;
  /** Preformatted threshold note, e.g. "limit −0.100". */
  thresholdLabel: string;
}

const APPROACH_FRACTION = 0.5;

function classifyDistance(
  /** Signed distance from the breach boundary; > 0 means safe. */
  safeDistance: number,
  /** Full allowed distance between "equal to control" and the boundary. */
  allowedDistance: number,
): DeltaStatus {
  if (safeDistance < 0) return "breached"; // strictly past the boundary (server: boundary is safe)
  if (allowedDistance > 0 && safeDistance <= allowedDistance * (1 - APPROACH_FRACTION)) {
    return "approaching";
  }
  return "within";
}

function fmtSigned(n: number, digits: number): string {
  const abs = Math.abs(n).toFixed(digits);
  if (n > 0) return `+${abs}`;
  if (n < 0) return `−${abs}`; // U+2212 minus for typographic consistency
  return `±${abs}`;
}

/**
 * Quality rule: breach when candidate mean < control mean − qualityDrop.
 * n/a unless both variants have a mean score.
 */
export function qualityDelta(
  control: VariantStats,
  candidate: VariantStats,
  t: GuardrailThresholds,
): MetricDelta {
  const thresholdLabel = `limit −${t.qualityDrop.toFixed(2)}`;
  if (control.meanScore === null || candidate.meanScore === null) {
    return { status: "na", label: "—", thresholdLabel };
  }
  const diff = candidate.meanScore - control.meanScore;
  const safe = diff + t.qualityDrop; // > 0 safe
  return {
    status: classifyDistance(safe, t.qualityDrop),
    label: fmtSigned(diff, 3),
    thresholdLabel,
  };
}

/**
 * Error-rate rule: breach when candidate rate > control rate + errorRateIncrease.
 */
export function errorRateDelta(
  control: VariantStats,
  candidate: VariantStats,
  t: GuardrailThresholds,
): MetricDelta {
  const thresholdLabel = `limit +${(t.errorRateIncrease * 100).toFixed(0)} pts`;
  const diffPts = (candidate.errorRate - control.errorRate) * 100;
  const safe = t.errorRateIncrease - (candidate.errorRate - control.errorRate);
  return {
    status: classifyDistance(safe, t.errorRateIncrease),
    label: `${fmtSigned(diffPts, 1)} pts`,
    thresholdLabel,
  };
}

/**
 * p95 latency rule: breach when candidate p95 > control p95 × latencyMultiplier.
 */
export function latencyDelta(
  control: VariantStats,
  candidate: VariantStats,
  t: GuardrailThresholds,
): MetricDelta {
  const thresholdLabel = `limit ×${t.latencyMultiplier}`;
  if (control.runs === 0 || candidate.runs === 0 || control.p95LatencyMs <= 0) {
    return { status: "na", label: "—", thresholdLabel };
  }
  const ratio = candidate.p95LatencyMs / control.p95LatencyMs;
  const safe = t.latencyMultiplier - ratio;
  return {
    status: classifyDistance(safe, t.latencyMultiplier - 1),
    label: `×${ratio.toFixed(2)}`,
    thresholdLabel,
  };
}

/**
 * Cost rule: breach when candidate mean cost > control mean cost × costMultiplier.
 */
export function costDelta(
  control: VariantStats,
  candidate: VariantStats,
  t: GuardrailThresholds,
): MetricDelta {
  const thresholdLabel = `limit ×${t.costMultiplier}`;
  if (
    control.meanCostUsd === null ||
    candidate.meanCostUsd === null ||
    control.meanCostUsd <= 0
  ) {
    return { status: "na", label: "—", thresholdLabel };
  }
  const ratio = candidate.meanCostUsd / control.meanCostUsd;
  const safe = t.costMultiplier - ratio;
  return {
    status: classifyDistance(safe, t.costMultiplier - 1),
    label: `×${ratio.toFixed(2)}`,
    thresholdLabel,
  };
}

/** Worst status across all four rules — drives the candidate card border. */
export function overallStatus(deltas: MetricDelta[]): DeltaStatus {
  const rank: Record<DeltaStatus, number> = { na: 0, within: 1, approaching: 2, breached: 3 };
  let worst: DeltaStatus = "na";
  for (const d of deltas) {
    if (rank[d.status] > rank[worst]) worst = d.status;
  }
  return worst === "na" ? "within" : worst;
}
