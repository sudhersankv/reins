import { describe, expect, it } from "vitest";
import { createReins, gitPrompts, ReinsError } from "../src/index.js";
import type { AIConfig } from "../src/index.js";
import {
  DEFAULTS,
  FakeEventSink,
  FakeFlagSource,
  FIXTURE_PROMPTS,
  createLogger,
  flagValue,
} from "./helpers.js";

function setup() {
  const flagSource = new FakeFlagSource();
  flagSource.handler = () => ({
    enabled: true,
    value: flagValue(),
    inExperiment: false,
  });
  const eventSink = new FakeEventSink();
  const { logger } = createLogger();
  const reins = createReins({
    flagSource,
    eventSink,
    prompts: gitPrompts({ dir: FIXTURE_PROMPTS }),
    defaults: { ...DEFAULTS },
    logger,
  });
  return { reins, eventSink };
}

describe("reins.feedback()", () => {
  it("emits ai_<key>__<name> with the numeric value and the run's identity", async () => {
    const { reins, eventSink } = setup();
    const cfg = await reins.get("support_bot", { identity: "user_42" });

    await reins.feedback(cfg, "thumbs_up", 1);

    expect(eventSink.metrics).toHaveLength(1);
    expect(eventSink.metrics[0]).toMatchObject({
      name: "ai_support_bot__thumbs_up",
      identifier: "user_42",
      value: 1,
    });
  });

  it("rejects invalid metric names as programmer errors", async () => {
    const { reins } = setup();
    const cfg = await reins.get("support_bot", { identity: "user_42" });

    await expect(reins.feedback(cfg, "__quality", 1)).rejects.toThrow(ReinsError);
    await expect(reins.feedback(cfg, "bad name", 1)).rejects.toThrow(ReinsError);
    await expect(reins.feedback(cfg, "", 1)).rejects.toThrow(ReinsError);
  });

  it("rejects non-numeric values", async () => {
    const { reins } = setup();
    const cfg = await reins.get("support_bot", { identity: "user_42" });

    await expect(reins.feedback(cfg, "thumbs_up", Number.NaN)).rejects.toThrow(ReinsError);
  });

  it("rejects a config not created by reins", async () => {
    const { reins } = setup();
    const foreign = { key: "support_bot", feature: "ai_support_bot" } as AIConfig;

    await expect(reins.feedback(foreign, "thumbs_up", 1)).rejects.toThrow(ReinsError);
  });
});
