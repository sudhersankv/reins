/**
 * Out-of-band change detection (drift). Pure functions: the guard loop snapshots what Reins
 * last applied to Flagsmith (baseline) and diffs it against the live env-default feature
 * state every tick. On a mismatch the rollout is paused (D4-safe: pausing never increases
 * exposure) and the diff is audited — Reins never reverts a human's dashboard change itself.
 */
import { createHash } from "node:crypto";

/** What Reins believes Flagsmith should look like for one rollout. */
export interface DriftBaseline {
  /** Candidate option weight (%) as last applied by Reins. */
  candidateWeight: number;
  /** Flag enabled state as last seen/applied. */
  enabled: boolean;
  /** Normalized hash of the env-default control value. */
  controlValueHash: string;
  /** Normalized hash of the candidate option's value. */
  candidateValueHash: string;
  /** Sorted "id:key" list of the feature's multivariate options. */
  optionSet: string[];
}

/** Minimal shapes so this module stays I/O-free. */
export interface FeatureStateLike {
  enabled: boolean;
  feature_state_value: string | null;
  multivariate_feature_state_values: {
    multivariate_feature_option: number;
    percentage_allocation: number;
  }[];
}

export interface OptionLike {
  id: number;
  key: string | null;
  string_value: string | null;
}

/**
 * Hash a flag value for drift comparison. JSON is normalized (sorted keys) first so a
 * dashboard save that only reformats whitespace does NOT count as a change.
 */
export function hashConfigValue(raw: string | null): string {
  let normalized = raw ?? "";
  if (raw !== null) {
    try {
      const parsed: unknown = JSON.parse(raw);
      normalized = stableStringify(parsed);
    } catch {
      normalized = raw;
    }
  }
  return createHash("sha256").update(normalized, "utf8").digest("hex").slice(0, 16);
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** Snapshot the live Flagsmith state for comparison against the baseline. */
export function buildSnapshot(
  candidateOptionId: number,
  featureState: FeatureStateLike,
  options: OptionLike[],
): DriftBaseline {
  const weight =
    featureState.multivariate_feature_state_values.find(
      (v) => v.multivariate_feature_option === candidateOptionId,
    )?.percentage_allocation ?? 0;
  const option = options.find((o) => o.id === candidateOptionId);
  return {
    candidateWeight: weight,
    enabled: featureState.enabled,
    controlValueHash: hashConfigValue(featureState.feature_state_value),
    candidateValueHash: hashConfigValue(option?.string_value ?? null),
    optionSet: options.map((o) => `${o.id}:${o.key ?? ""}`).sort(),
  };
}

/**
 * Diff expected (Reins-applied baseline) vs actual (live Flagsmith). Every diff is a
 * compact human line — weights and enabled carry before/after; value changes are named but
 * never carry the values themselves (no prompt text in audits).
 */
export function diffBaseline(expected: DriftBaseline, actual: DriftBaseline): string[] {
  const diffs: string[] = [];
  if (actual.candidateWeight !== expected.candidateWeight) {
    diffs.push(`candidate weight ${expected.candidateWeight}% → ${actual.candidateWeight}%`);
  }
  if (actual.enabled !== expected.enabled) {
    diffs.push(
      `flag ${expected.enabled ? "enabled" : "disabled"} → ${actual.enabled ? "enabled" : "disabled"}`,
    );
  }
  if (actual.controlValueHash !== expected.controlValueHash) {
    diffs.push("control value changed outside Reins");
  }
  if (actual.candidateValueHash !== expected.candidateValueHash) {
    diffs.push("candidate value changed outside Reins");
  }
  const added = actual.optionSet.filter((o) => !expected.optionSet.includes(o));
  const removed = expected.optionSet.filter((o) => !actual.optionSet.includes(o));
  if (added.length > 0) {
    diffs.push(`options added outside Reins: ${added.join(", ")}`);
  }
  if (removed.length > 0) {
    diffs.push(`options removed outside Reins: ${removed.join(", ")}`);
  }
  return diffs;
}
