import { describe, expect, it } from "vitest";
import { planSetup, type PlanInput } from "../src/setup-flags.js";

const CONTROL_JSON = JSON.stringify({
  reins: 1,
  variant: "control",
  model: "acme/cloud-large",
  prompt: "support_bot@1",
  params: { temperature: 0.2, max_tokens: 500 },
});
const CANDIDATE_JSON = JSON.stringify({
  reins: 1,
  variant: "candidate",
  model: "acme/cloud-small",
  prompt: "support_bot@2",
  params: { temperature: 0.5, max_tokens: 120 },
});

function base(overrides: Partial<PlanInput> = {}): PlanInput {
  return {
    envName: "Development",
    allowedEnvName: undefined,
    featureExists: true,
    initialValue: CONTROL_JSON,
    option: { key: "candidate", string_value: CANDIDATE_JSON },
    featureState: { feature_state_value: CONTROL_JSON, candidateWeight: 0 },
    ...overrides,
  };
}

describe("planSetup (pure planning for setup-flags)", () => {
  it("creates everything on a fresh project in Development", () => {
    const plan = planSetup(base({ featureExists: false, option: undefined, featureState: undefined }));
    expect(plan.refuse).toBeUndefined();
    expect(plan.createFeature).toBe(true);
    expect(plan.createOption).toBe(true);
    expect(plan.pinWeight).toBe(false); // creation defaults handle it
  });

  it("is a no-op when everything is already correct", () => {
    const plan = planSetup(base());
    expect(plan.refuse).toBeUndefined();
    expect(plan.createFeature).toBe(false);
    expect(plan.createOption).toBe(false);
    expect(plan.updateOption).toBe(false);
    expect(plan.repairControlValue).toBe(false);
    expect(plan.pinWeight).toBe(false);
    expect(plan.weightNote).toBeUndefined();
  });

  it("refuses non-Development environments without explicit --env consent", () => {
    const plan = planSetup(base({ envName: "Production" }));
    expect(plan.refuse).toContain("Production");
    expect(plan.refuse).toContain("--env");
  });

  it("refuses when --env does not match the environment the key resolves to", () => {
    const plan = planSetup(base({ envName: "Production", allowedEnvName: "Staging" }));
    expect(plan.refuse).toContain("Staging");
    expect(plan.refuse).toContain("Production");
  });

  it("allows a non-Development environment only with matching explicit --env", () => {
    const plan = planSetup(base({ envName: "Production", allowedEnvName: "Production" }));
    expect(plan.refuse).toBeUndefined();
  });

  it("NEVER resets a non-zero candidate weight — a rollout may be in progress", () => {
    const plan = planSetup(
      base({ featureState: { feature_state_value: CONTROL_JSON, candidateWeight: 5 } }),
    );
    expect(plan.pinWeight).toBe(false);
    expect(plan.weightNote).toContain("5%");
    expect(plan.weightNote).toContain("leaving weights alone");
  });

  it("pins the weight only when no mv value row exists yet", () => {
    const plan = planSetup(
      base({ featureState: { feature_state_value: CONTROL_JSON, candidateWeight: undefined } }),
    );
    expect(plan.pinWeight).toBe(true);
  });

  it("repairs a stale control value (e.g. written before the control-key convention)", () => {
    const stale = CONTROL_JSON.replace('"control"', '"control-old"');
    const plan = planSetup(
      base({ featureState: { feature_state_value: stale, candidateWeight: 0 } }),
    );
    expect(plan.repairControlValue).toBe(true);
    expect(plan.pinWeight).toBe(false);
  });

  it("updates the option when its key or value drifted", () => {
    expect(planSetup(base({ option: { key: null, string_value: CANDIDATE_JSON } })).updateOption).toBe(true);
    expect(planSetup(base({ option: { key: "candidate", string_value: "{}" } })).updateOption).toBe(true);
  });

  it("notes when the feature has no state in this environment", () => {
    const plan = planSetup(base({ featureState: undefined }));
    expect(plan.refuse).toBeUndefined();
    expect(plan.stateNote).toContain("no feature state");
    expect(plan.pinWeight).toBe(false);
    expect(plan.repairControlValue).toBe(false);
  });
});
