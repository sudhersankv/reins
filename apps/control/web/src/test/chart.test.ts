import { describe, expect, it } from "vitest";
import { mergeDistancePx, mergeMarkers, type ChartMarker } from "../components/TimeseriesChart";

const INNER = 662; // 720 − left 46 − right 12

function marker(x: number, action: string, key = x): ChartMarker {
  const breach = new Set(["breach", "manual_rollback", "rollback_applied"]);
  return { x, action, isBreach: breach.has(action), key };
}

describe("mergeMarkers — events seconds apart share one marker", () => {
  it("merges create/start/weight-set into a single labelled marker", () => {
    const merged = mergeMarkers(
      [marker(100, "create_rollout", 1), marker(104, "start", 2), marker(106, "set_weight_applied", 3)],
      INNER,
    );
    expect(merged).toHaveLength(1);
    expect(merged[0]!.label).toBe("created · start · weight set");
    expect(merged[0]!.isBreach).toBe(false);
  });

  it("merges breach + rollback_applied and keeps breach styling", () => {
    const merged = mergeMarkers([marker(300, "breach", 1), marker(302, "rollback_applied", 2)], INNER);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.label).toBe("breach · rolled back");
    expect(merged[0]!.isBreach).toBe(true);
  });

  it("keeps markers farther than ~2% of the width apart", () => {
    const gap = mergeDistancePx(INNER) + 2;
    const merged = mergeMarkers([marker(100, "start"), marker(100 + gap, "approve")], INNER);
    expect(merged).toHaveLength(2);
  });

  it("collapses duplicate labels within a group", () => {
    const merged = mergeMarkers([marker(100, "manual_rollback"), marker(101, "rollback_applied")], INNER);
    expect(merged[0]!.label).toBe("rolled back");
    expect(merged[0]!.isBreach).toBe(true);
  });

  it("sorts unsorted input and anchors at the first event", () => {
    const merged = mergeMarkers([marker(110, "start", 2), marker(100, "create_rollout", 1)], INNER);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.x).toBe(100);
    expect(merged[0]!.label).toBe("created · start");
  });

  it("merge distance is 2% of the inner width", () => {
    expect(mergeDistancePx(662)).toBeCloseTo(13.24, 2);
  });
});
