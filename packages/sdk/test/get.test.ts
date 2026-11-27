import { describe, expect, it } from "vitest";
import { createReins, gitPrompts, PromptNotFoundError, ReinsError } from "../src/index.js";
import {
  DEFAULTS,
  FakeEventSink,
  FakeFlagSource,
  FIXTURE_PROMPTS,
  createLogger,
  flagValue,
} from "./helpers.js";

function setup(handler?: FakeFlagSource["handler"]) {
  const flagSource = new FakeFlagSource();
  if (handler) {
    flagSource.handler = handler;
  }
  const eventSink = new FakeEventSink();
  const { logger, messages } = createLogger();
  const reins = createReins({
    flagSource,
    eventSink,
    prompts: gitPrompts({ dir: FIXTURE_PROMPTS }),
    defaults: { ...DEFAULTS },
    logger,
  });
  return { reins, flagSource, eventSink, messages };
}

const inExperiment = { inExperiment: true, variantKey: "candidate", experimentId: 7 };

describe("reins.get()", () => {
  it("resolves a valid flag value into an AI config", async () => {
    const { reins, flagSource } = setup(() => ({
      enabled: true,
      value: flagValue(),
      ...inExperiment,
    }));

    const cfg = await reins.get("support_bot", { identity: "user_42" });

    expect(cfg.key).toBe("support_bot");
    expect(cfg.feature).toBe("ai_support_bot");
    expect(cfg.source).toBe("flagsmith");
    expect(cfg.variant).toBe("candidate");
    expect(cfg.model).toBe("openai/gpt-5");
    expect(cfg.params).toEqual({ temperature: 0.7 });
    expect(cfg.prompt.ref).toBe("support_bot@2");
    expect(cfg.prompt.text).toContain("improved support bot");
    expect(cfg.inExperiment).toBe(true);
    expect(cfg.runId).toMatch(/^[0-9a-f-]{36}$/);
    expect(flagSource.evaluations).toHaveLength(1);
    expect(flagSource.evaluations[0]!.feature).toBe("ai_support_bot");
  });

  it("passes identity and traits to the flag source", async () => {
    const { reins, flagSource } = setup(() => ({
      enabled: true,
      value: flagValue(),
      inExperiment: false,
    }));

    await reins.get("support_bot", {
      identity: "user_42",
      sessionId: "conv_9",
      traits: { plan: "pro" },
    });

    expect(flagSource.evaluations[0]).toMatchObject({
      feature: "ai_support_bot",
      identity: "user_42",
      traits: { plan: "pro" },
    });
  });

  it("falls back to defaults on invalid JSON and logs a warning", async () => {
    const { reins, messages } = setup(() => ({
      enabled: true,
      value: "{not json",
      inExperiment: false,
    }));

    const cfg = await reins.get("support_bot", { identity: "user_42" });

    expect(cfg.source).toBe("default");
    expect(cfg.variant).toBe("control");
    expect(cfg.model).toBe("anthropic/claude-haiku-4-5");
    expect(cfg.params).toEqual({ temperature: 0.3 });
    expect(cfg.prompt.ref).toBe("support_bot@1");
    expect(messages.warn.some((m) => m.includes("invalid AI config value"))).toBe(true);
  });

  it("falls back to defaults on a schema-invalid value", async () => {
    const { reins, messages } = setup(() => ({
      enabled: true,
      value: flagValue({ reins: 2 }),
      inExperiment: false,
    }));

    const cfg = await reins.get("support_bot", { identity: "user_42" });

    expect(cfg.source).toBe("default");
    expect(messages.warn.some((m) => m.includes("invalid AI config value"))).toBe(true);
  });

  it("falls back to defaults when the flag is disabled (kill switch)", async () => {
    const { reins } = setup(() => ({ enabled: false, value: flagValue(), inExperiment: false }));

    const cfg = await reins.get("support_bot", { identity: "user_42" });

    expect(cfg.source).toBe("default");
    expect(cfg.variant).toBe("control");
  });

  it("falls back to defaults with source 'default' when Flagsmith throws", async () => {
    const { reins, messages } = setup(() => {
      throw new Error("connect ECONNREFUSED");
    });

    const cfg = await reins.get("support_bot", { identity: "user_42" });

    expect(cfg.source).toBe("default");
    expect(cfg.inExperiment).toBe(false);
    expect(messages.warn.some((m) => m.includes("Flagsmith evaluation failed"))).toBe(true);
  });

  it("falls back to defaults when the flag's prompt file is missing", async () => {
    const { reins, messages } = setup(() => ({
      enabled: true,
      value: flagValue({ prompt: "support_bot@99" }),
      inExperiment: false,
    }));

    const cfg = await reins.get("support_bot", { identity: "user_42" });

    expect(cfg.source).toBe("default");
    expect(cfg.prompt.ref).toBe("support_bot@1");
    expect(messages.warn.some((m) => m.includes("could not be loaded"))).toBe(true);
  });

  it("throws for an unknown key with no default (programmer error)", async () => {
    const { reins } = setup();
    await expect(reins.get("nope", { identity: "user_42" })).rejects.toThrow(ReinsError);
    await expect(reins.get("nope", { identity: "user_42" })).rejects.toThrow(
      /Unknown AI config key "nope"/,
    );
  });

  it("throws when the default's prompt file is missing (programmer error)", async () => {
    const flagSource = new FakeFlagSource(); // disabled -> default path
    const { logger } = createLogger();
    const reins = createReins({
      flagSource,
      prompts: gitPrompts({ dir: FIXTURE_PROMPTS }),
      defaults: { ghost: { model: "m", prompt: "ghost@1" } },
      logger,
    });

    await expect(reins.get("ghost", { identity: "user_42" })).rejects.toThrow(
      PromptNotFoundError,
    );
  });

  it("throws when ctx.identity is missing", async () => {
    const { reins } = setup();
    await expect(
      reins.get("support_bot", { identity: "" }),
    ).rejects.toThrow(/identity/);
  });

  it("records one exposure per get at the point of use when in an experiment", async () => {
    const { reins, flagSource } = setup(() => ({
      enabled: true,
      value: flagValue(),
      ...inExperiment,
    }));

    await reins.get("support_bot", { identity: "user_42", sessionId: "conv_9" });
    expect(flagSource.exposures).toHaveLength(1);
    expect(flagSource.exposures[0]).toMatchObject({
      feature: "ai_support_bot",
      identity: "user_42",
    });
    expect(flagSource.exposures[0]!.evaluation).toMatchObject({
      inExperiment: true,
      variantKey: "candidate",
      experimentId: 7,
    });

    // Cache hit: no re-evaluation, but the config is being used again -> one more exposure.
    await reins.get("support_bot", { identity: "user_42", sessionId: "conv_9" });
    expect(flagSource.evaluations).toHaveLength(1);
    expect(flagSource.exposures).toHaveLength(2);
  });

  it("records no exposure when the identity is not in an experiment", async () => {
    const { reins, flagSource } = setup(() => ({
      enabled: true,
      value: flagValue(),
      inExperiment: false,
    }));

    await reins.get("support_bot", { identity: "user_42" });
    expect(flagSource.exposures).toHaveLength(0);
  });

  it("records no exposure for configs resolved from defaults", async () => {
    const { reins, flagSource } = setup(() => {
      throw new Error("down");
    });

    await reins.get("support_bot", { identity: "user_42" });
    expect(flagSource.exposures).toHaveLength(0);
  });

  it("keeps a session sticky to its variant when the flag changes underneath", async () => {
    // The flag "changes weight" between the two gets: the second evaluation would serve v3.
    const variants = ["candidate", "candidate_v3"];
    let calls = 0;
    const { reins, flagSource } = setup(() => ({
      enabled: true,
      value: flagValue({ variant: variants[calls++ % 2] }),
      ...inExperiment,
    }));

    const first = await reins.get("support_bot", { identity: "user_42", sessionId: "conv_9" });
    const second = await reins.get("support_bot", { identity: "user_42", sessionId: "conv_9" });

    expect(first.variant).toBe("candidate");
    expect(second.variant).toBe("candidate"); // sticky, not candidate_v3
    expect(second).toBe(first); // same cached object
    expect(flagSource.evaluations).toHaveLength(1); // the change was never even seen
  });

  it("re-evaluates for a different sessionId", async () => {
    const { reins, flagSource } = setup(() => ({
      enabled: true,
      value: flagValue(),
      inExperiment: false,
    }));

    await reins.get("support_bot", { identity: "user_42", sessionId: "conv_9" });
    await reins.get("support_bot", { identity: "user_42", sessionId: "conv_10" });

    expect(flagSource.evaluations).toHaveLength(2);
  });

  it("does not cache without a sessionId", async () => {
    const { reins, flagSource } = setup(() => ({
      enabled: true,
      value: flagValue(),
      inExperiment: false,
    }));

    const a = await reins.get("support_bot", { identity: "user_42" });
    const b = await reins.get("support_bot", { identity: "user_42" });

    expect(flagSource.evaluations).toHaveLength(2);
    expect(a).not.toBe(b);
  });

  it("uses the flag value's params, falling back to default params when absent", async () => {
    const { reins } = setup(() => ({
      enabled: true,
      value: flagValue({ params: undefined }),
      inExperiment: false,
    }));

    const cfg = await reins.get("support_bot", { identity: "user_42" });
    expect(cfg.params).toEqual({ temperature: 0.3 });
  });

  it("renders prompt variables through cfg.prompt.render", async () => {
    const { reins } = setup(() => ({
      enabled: true,
      value: flagValue(),
      inExperiment: false,
    }));

    const cfg = await reins.get("support_bot", { identity: "user_42" });
    expect(cfg.prompt.render({ tone: "friendly" })).toContain("Tone: friendly");
  });

  it("warns once per feature+variant when the value variant differs from the option key", async () => {
    const { reins, messages } = setup(() => ({
      enabled: true,
      value: flagValue({ variant: "candidate" }),
      inExperiment: false,
      variantKey: "mv-option-key",
    }));

    const first = await reins.get("support_bot", { identity: "user_42" });
    await reins.get("support_bot", { identity: "user_99" }); // same mismatch, different identity

    expect(first.variant).toBe("candidate"); // cfg keeps the value's label
    const mismatchWarnings = messages.warn.filter((m) => m.includes("does not match the Flagsmith option key"));
    expect(mismatchWarnings).toHaveLength(1);
  });

  it("handles the reserved control key without warnings (Flagsmith reports variant 'control')", async () => {
    const { reins, messages } = setup(() => ({
      enabled: true,
      value: flagValue({ variant: "control" }),
      inExperiment: false,
      variantKey: "control", // the control value is reported under Flagsmith's reserved key
    }));

    const cfg = await reins.get("support_bot", { identity: "user_42" });

    expect(cfg.source).toBe("flagsmith");
    expect(cfg.variant).toBe("control");
    expect(messages.warn.filter((m) => m.includes("does not match"))).toHaveLength(0);
  });

  it("handles a feature with no multivariate options (variantKey undefined) without warnings", async () => {
    const { reins, messages } = setup(() => ({
      enabled: true,
      value: flagValue({ variant: "control" }),
      inExperiment: false,
      // no variantKey: the feature has only the control value, nothing to mismatch against
    }));

    const cfg = await reins.get("support_bot", { identity: "user_42" });

    expect(cfg.source).toBe("flagsmith");
    expect(cfg.variant).toBe("control");
    expect(messages.warn.filter((m) => m.includes("does not match"))).toHaveLength(0);
  });
});
