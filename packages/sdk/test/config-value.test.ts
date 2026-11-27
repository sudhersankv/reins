import { describe, expect, it } from "vitest";
import { parseAIConfigValue } from "../src/index.js";

const valid = {
  reins: 1,
  variant: "baseline",
  model: "anthropic/claude-haiku-4-5",
  prompt: "support_bot@1",
  params: { temperature: 0.3, max_tokens: 400 },
};

describe("parseAIConfigValue", () => {
  it("accepts a valid JSON string", () => {
    const result = parseAIConfigValue(JSON.stringify(valid));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual(valid);
    }
  });

  it("accepts an already-parsed object", () => {
    const result = parseAIConfigValue(valid);
    expect(result.ok).toBe(true);
  });

  it("accepts a missing params field", () => {
    const { params, ...rest } = valid;
    void params;
    const result = parseAIConfigValue(rest);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.params).toBeUndefined();
    }
  });

  it("passes params through untouched (nested objects preserved)", () => {
    const params = { temperature: 0.3, stop: ["a", "b"], nested: { x: 1 } };
    const result = parseAIConfigValue({ ...valid, params });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.params).toEqual(params);
    }
  });

  it("rejects non-JSON strings without throwing", () => {
    const result = parseAIConfigValue("{not json");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("not valid JSON");
    }
  });

  it("rejects a schema version other than 1", () => {
    expect(parseAIConfigValue({ ...valid, reins: 2 }).ok).toBe(false);
  });

  it("rejects missing required fields", () => {
    expect(parseAIConfigValue({ reins: 1 }).ok).toBe(false);
    expect(parseAIConfigValue({ ...valid, variant: "" }).ok).toBe(false);
    expect(parseAIConfigValue({ ...valid, model: "" }).ok).toBe(false);
  });

  it("rejects prompt values that are not refs (inline text is not allowed)", () => {
    expect(parseAIConfigValue({ ...valid, prompt: "You are a bot." }).ok).toBe(false);
    expect(parseAIConfigValue({ ...valid, prompt: "noversion" }).ok).toBe(false);
  });

  it("rejects null, arrays and primitives", () => {
    expect(parseAIConfigValue(null).ok).toBe(false);
    expect(parseAIConfigValue(undefined).ok).toBe(false);
    expect(parseAIConfigValue([]).ok).toBe(false);
    expect(parseAIConfigValue(42).ok).toBe(false);
    expect(parseAIConfigValue(true).ok).toBe(false);
  });

  it("strips unknown keys", () => {
    const result = parseAIConfigValue({ ...valid, extra: "drop me" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect("extra" in result.value).toBe(false);
    }
  });

  it("never throws", () => {
    const inputs: unknown[] = [
      "{",
      "[[[",
      { reins: "one", variant: 1, model: null, prompt: 0 },
      "support_bot@1",
      Symbol.for("x") as unknown,
    ];
    for (const input of inputs) {
      expect(() => parseAIConfigValue(input)).not.toThrow();
    }
  });
});
