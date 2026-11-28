import { describe, expect, it } from "vitest";
import {
  buildSnapshot,
  diffBaseline,
  hashConfigValue,
  type DriftBaseline,
} from "../src/drift.js";

const CONTROL = JSON.stringify({ reins: 1, variant: "control", model: "m/a", prompt: "p@1" });
const CANDIDATE = JSON.stringify({ reins: 1, variant: "candidate", model: "m/b", prompt: "p@2" });

function baseline(over: Partial<DriftBaseline> = {}): DriftBaseline {
  return {
    candidateWeight: 5,
    enabled: true,
    controlValueHash: hashConfigValue(CONTROL),
    candidateValueHash: hashConfigValue(CANDIDATE),
    optionSet: ["1001:candidate"],
    ...over,
  };
}

function snapshot(over: Partial<DriftBaseline> = {}): DriftBaseline {
  return baseline(over);
}

describe("hashConfigValue", () => {
  it("ignores JSON whitespace and key order (dashboard re-save is not drift)", () => {
    const pretty = `{\n  "prompt": "p@1",\n  "model": "m/a",\n  "reins": 1, "variant": "control"\n}`;
    expect(hashConfigValue(pretty)).toBe(hashConfigValue(CONTROL));
  });

  it("changes when the value actually changes", () => {
    const other = JSON.stringify({ reins: 1, variant: "control", model: "m/c", prompt: "p@1" });
    expect(hashConfigValue(other)).not.toBe(hashConfigValue(CONTROL));
  });

  it("handles null and non-JSON", () => {
    expect(hashConfigValue(null)).toBe(hashConfigValue(null));
    expect(hashConfigValue("not json")).toBe(hashConfigValue("not json"));
    expect(hashConfigValue("not json")).not.toBe(hashConfigValue("other"));
  });
});

describe("buildSnapshot", () => {
  it("reads weight, enabled, hashes and the option set", () => {
    const snap = buildSnapshot(
      1001,
      {
        enabled: false,
        feature_state_value: CONTROL,
        multivariate_feature_state_values: [
          { multivariate_feature_option: 1001, percentage_allocation: 25 },
        ],
      },
      [{ id: 1001, key: "candidate", string_value: CANDIDATE }],
    );
    expect(snap.candidateWeight).toBe(25);
    expect(snap.enabled).toBe(false);
    expect(snap.controlValueHash).toBe(hashConfigValue(CONTROL));
    expect(snap.candidateValueHash).toBe(hashConfigValue(CANDIDATE));
    expect(snap.optionSet).toEqual(["1001:candidate"]);
  });

  it("missing candidate mv row means weight 0", () => {
    const snap = buildSnapshot(
      1001,
      { enabled: true, feature_state_value: CONTROL, multivariate_feature_state_values: [] },
      [],
    );
    expect(snap.candidateWeight).toBe(0);
  });
});

describe("diffBaseline", () => {
  it("no diff when identical", () => {
    expect(diffBaseline(baseline(), snapshot())).toEqual([]);
  });

  it("weight edit with before/after", () => {
    const diffs = diffBaseline(baseline(), snapshot({ candidateWeight: 40 }));
    expect(diffs).toEqual(["candidate weight 5% → 40%"]);
  });

  it("flag disabled", () => {
    const diffs = diffBaseline(baseline(), snapshot({ enabled: false }));
    expect(diffs).toEqual(["flag enabled → disabled"]);
  });

  it("control value changed — named, never the value itself", () => {
    const other = JSON.stringify({ reins: 1, variant: "control", model: "m/c", prompt: "p@9" });
    const diffs = diffBaseline(baseline(), snapshot({ controlValueHash: hashConfigValue(other) }));
    expect(diffs).toEqual(["control value changed outside Reins"]);
    expect(diffs[0]).not.toContain("m/c");
    expect(diffs[0]).not.toContain("p@9");
  });

  it("candidate value changed", () => {
    const other = JSON.stringify({ reins: 1, variant: "candidate", model: "m/z", prompt: "p@7" });
    const diffs = diffBaseline(baseline(), snapshot({ candidateValueHash: hashConfigValue(other) }));
    expect(diffs).toEqual(["candidate value changed outside Reins"]);
  });

  it("option added and removed", () => {
    const added = diffBaseline(baseline(), snapshot({ optionSet: ["1001:candidate", "1002:concise"] }));
    expect(added).toEqual(["options added outside Reins: 1002:concise"]);
    const removed = diffBaseline(baseline({ optionSet: ["1001:candidate", "1002:concise"] }), snapshot());
    expect(removed).toEqual(["options removed outside Reins: 1002:concise"]);
  });

  it("multiple simultaneous diffs are all reported", () => {
    const diffs = diffBaseline(
      baseline(),
      snapshot({ candidateWeight: 0, enabled: false, optionSet: [] }),
    );
    expect(diffs).toHaveLength(3); // weight, enabled, option removed — control+candidate unchanged
    expect(diffs.join(" ")).toContain("candidate weight 5% → 0%");
    expect(diffs.join(" ")).toContain("flag enabled → disabled");
    expect(diffs.join(" ")).toContain("options removed outside Reins: 1001:candidate");
  });
});
