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
const CONCISE_JSON = JSON.stringify({
  reins: 1,
  variant: "concise",
  model: "acme/cloud-large",
  prompt: "support_bot@3",
  params: { temperature: 0.2, max_tokens: 180, context_k: 1 },
});

const DESIRED = [
  { key: "candidate", json: CANDIDATE_JSON },
  { key: "concise", json: CONCISE_JSON },
];

function base(overrides: Partial<PlanInput> = {}): PlanInput {
  return {
    envName: "Development",
    allowedEnvName: undefined,
    featureExists: true,
    initialValue: CONTROL_JSON,
    desiredOptions: DESIRED,
    existingOptions: [
      { id: 3, key: "candidate", string_value: CANDIDATE_JSON },
      { id: 7, key: "concise", string_value: CONCISE_JSON },
    ],
    featureState: {
      feature_state_value: CONTROL_JSON,
      weights: [
        { optionId: 3, allocation: 0 },
        { optionId: 7, allocation: 0 },
      ],
    },
    ...overrides,
  };
}

function planFor(plan: ReturnType<typeof planSetup>, key: string) {
  const p = plan.optionPlans.find((o) => o.key === key);
  if (!p) throw new Error(`no option plan for ${key}`);
  return p;
}

describe("planSetup (pure planning for setup-flags)", () => {
  it("creates everything on a fresh project in Development", () => {
    const plan = planSetup(
      base({ featureExists: false, existingOptions: [], featureState: undefined }),
    );
    expect(plan.refuse).toBeUndefined();
    expect(plan.createFeature).toBe(true);
    expect(plan.optionPlans.map((o) => `${o.key}:${o.action}`)).toEqual([
      "candidate:create",
      "concise:create",
    ]);
    expect(plan.optionPlans.every((o) => !o.pinWeight)).toBe(true); // creation defaults handle it
  });

  it("is a no-op when everything is already correct", () => {
    const plan = planSetup(base());
    expect(plan.refuse).toBeUndefined();
    expect(plan.createFeature).toBe(false);
    expect(plan.repairControlValue).toBe(false);
    for (const key of ["candidate", "concise"]) {
      expect(planFor(plan, key).action).toBe("none");
      expect(planFor(plan, key).pinWeight).toBe(false);
      expect(planFor(plan, key).weightNote).toBeUndefined();
    }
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

  it("NEVER resets a non-zero weight — a rollout may be in progress", () => {
    const plan = planSetup(
      base({
        featureState: {
          feature_state_value: CONTROL_JSON,
          weights: [
            { optionId: 3, allocation: 5 },
            { optionId: 7, allocation: 0 },
          ],
        },
      }),
    );
    expect(planFor(plan, "candidate").pinWeight).toBe(false);
    expect(planFor(plan, "candidate").weightNote).toContain("5%");
    expect(planFor(plan, "candidate").weightNote).toContain("leaving weights alone");
    // …while the other option is still a no-op.
    expect(planFor(plan, "concise").pinWeight).toBe(false);
  });

  it("pins the weight only when no mv value row exists yet", () => {
    const plan = planSetup(
      base({
        featureState: { feature_state_value: CONTROL_JSON, weights: [{ optionId: 3, allocation: 0 }] },
      }),
    );
    expect(planFor(plan, "candidate").pinWeight).toBe(false);
    expect(planFor(plan, "concise").pinWeight).toBe(true);
  });

  it("repairs a stale control value (e.g. written before the control-key convention)", () => {
    const stale = CONTROL_JSON.replace('"control"', '"control-old"');
    const plan = planSetup(base({ featureState: { ...base().featureState!, feature_state_value: stale } }));
    expect(plan.repairControlValue).toBe(true);
  });

  it("updates an option when its value drifted; creates a missing one", () => {
    const plan = planSetup(
      base({
        existingOptions: [{ id: 3, key: "candidate", string_value: "{}" }],
        featureState: { feature_state_value: CONTROL_JSON, weights: [{ optionId: 3, allocation: 0 }] },
      }),
    );
    expect(planFor(plan, "candidate").action).toBe("update");
    expect(planFor(plan, "candidate").optionId).toBe(3);
    expect(planFor(plan, "concise").action).toBe("create");
    expect(planFor(plan, "concise").pinWeight).toBe(true);
  });

  it("notes when the feature has no state in this environment", () => {
    const plan = planSetup(base({ featureState: undefined }));
    expect(plan.refuse).toBeUndefined();
    expect(plan.stateNote).toContain("no feature state");
    expect(plan.repairControlValue).toBe(false);
    expect(planFor(plan, "candidate").pinWeight).toBe(false);
  });
});
