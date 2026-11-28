import { describe, expect, it } from "vitest";
import { planLangfuse, createReinsFromEnv } from "../src/reins-client.js";
import type { Logger } from "reins";

const silentLogger: Logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

const KEYS = { baseUrl: "https://lf.example", publicKey: "pk", secretKey: "sk" };

describe("planLangfuse (pure config selection)", () => {
  it("defaults: git prompts, no tracing, no notes", () => {
    const plan = planLangfuse({ offline: false, promptStoreEnv: "git", baseUrl: "", publicKey: "", secretKey: "" });
    expect(plan).toEqual({ tracing: false, promptStore: "git", notes: [] });
  });

  it("traces when all LANGFUSE_* are set and not offline", () => {
    const plan = planLangfuse({ offline: false, promptStoreEnv: "git", ...KEYS });
    expect(plan.tracing).toBe(true);
    expect(plan.notes).toEqual([]);
  });

  it("PROMPT_STORE=langfuse with keys chains Langfuse over git", () => {
    const plan = planLangfuse({ offline: false, promptStoreEnv: "langfuse", ...KEYS });
    expect(plan.promptStore).toBe("chain");
    expect(plan.tracing).toBe(true);
  });

  it("PROMPT_STORE=langfuse without keys falls back to git with a note", () => {
    const plan = planLangfuse({ offline: false, promptStoreEnv: "langfuse", baseUrl: "", publicKey: "", secretKey: "" });
    expect(plan.promptStore).toBe("git");
    expect(plan.notes.join(" ")).toContain("LANGFUSE_* is incomplete");
  });

  it("--offline disables both tracing and the Langfuse prompt store", () => {
    const plan = planLangfuse({ offline: true, promptStoreEnv: "langfuse", ...KEYS });
    expect(plan.tracing).toBe(false);
    expect(plan.promptStore).toBe("git");
    expect(plan.notes.join(" ")).toContain("--offline");
  });

  it("partial keys: no tracing, one clear note", () => {
    const plan = planLangfuse({ offline: false, promptStoreEnv: "git", baseUrl: KEYS.baseUrl, publicKey: "", secretKey: "" });
    expect(plan.tracing).toBe(false);
    expect(plan.notes).toHaveLength(1);
    expect(plan.notes[0]).toContain("partially set");
  });

  it("unknown PROMPT_STORE falls back to git with a note", () => {
    const plan = planLangfuse({ offline: false, promptStoreEnv: "redis", baseUrl: "", publicKey: "", secretKey: "" });
    expect(plan.promptStore).toBe("git");
    expect(plan.notes.join(" ")).toContain('unknown PROMPT_STORE "redis"');
  });
});

describe("createReinsFromEnv (factory smoke)", () => {
  it("builds and closes a client offline (no network at construction time)", async () => {
    const reins = createReinsFromEnv({ logger: silentLogger, offline: true });
    await reins.close();
    expect(typeof reins.get).toBe("function");
  });
});
