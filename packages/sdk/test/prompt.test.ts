import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  PromptNotFoundError,
  ReinsError,
  defaultStrictRender,
  gitPrompts,
  parsePromptRef,
  renderPrompt,
} from "../src/index.js";
import { FIXTURE_PROMPTS } from "./helpers.js";

describe("renderPrompt", () => {
  it("replaces {{var}} placeholders, tolerating inner whitespace", () => {
    expect(renderPrompt("Hi {{name}}, you are {{  role  }}.", { name: "Ada", role: "admin" })).toBe(
      "Hi Ada, you are admin.",
    );
  });

  it("stringifies values", () => {
    expect(renderPrompt("n={{n}} ok={{ok}}", { n: 42, ok: true })).toBe("n=42 ok=true");
  });

  it("throws on a missing variable when strict", () => {
    expect(() => renderPrompt("Hi {{name}}", {}, { strict: true })).toThrow(ReinsError);
    expect(() => renderPrompt("Hi {{name}}", {}, { strict: true })).toThrow(/Missing prompt variable/);
  });

  it("renders an empty string for a missing variable when not strict", () => {
    expect(renderPrompt("Hi {{name}}!", {}, { strict: false })).toBe("Hi !");
  });

  it("is strict by default outside production (NODE_ENV is 'test' here)", () => {
    expect(defaultStrictRender()).toBe(true);
    expect(() => renderPrompt("Hi {{name}}", {})).toThrow(ReinsError);
  });

  it("treats a present-but-nullish variable as present", () => {
    expect(renderPrompt("v={{v}}", { v: 0 })).toBe("v=0");
  });
});

describe("parsePromptRef", () => {
  it("splits name@version", () => {
    expect(parsePromptRef("support_bot@3")).toEqual({ name: "support_bot", version: "3" });
    expect(parsePromptRef("a.b-c_d@1.2")).toEqual({ name: "a.b-c_d", version: "1.2" });
  });

  it("rejects malformed refs", () => {
    for (const bad of ["noat", "a@", "@b", "a@b@c", "", "a b@1", "a@1 2"]) {
      expect(() => parsePromptRef(bad), bad).toThrow(ReinsError);
    }
  });

  it("rejects path traversal segments", () => {
    for (const bad of ["../x@1", "a@..", "a/b@1", "a@x\\y", ".@1"]) {
      expect(() => parsePromptRef(bad), bad).toThrow(ReinsError);
    }
  });
});

describe("gitPrompts", () => {
  it("reads prompts/<name>/<version>.md", async () => {
    const store = gitPrompts({ dir: FIXTURE_PROMPTS });
    const prompt = await store.get("support_bot@1");
    expect(prompt.ref).toBe("support_bot@1");
    expect(prompt.text).toContain("helpful support bot");
  });

  it("caches file contents per ref", async () => {
    const store = gitPrompts({ dir: FIXTURE_PROMPTS });
    const first = await store.get("support_bot@1");
    const second = await store.get("support_bot@1");
    expect(second).toBe(first); // same cached object, one disk read
  });

  it("throws PromptNotFoundError for a missing file", async () => {
    const store = gitPrompts({ dir: FIXTURE_PROMPTS });
    await expect(store.get("support_bot@99")).rejects.toThrow(PromptNotFoundError);
    await expect(store.get("ghost@1")).rejects.toThrow(PromptNotFoundError);
  });

  it("rejects traversal refs before touching the disk", async () => {
    const store = gitPrompts({ dir: FIXTURE_PROMPTS });
    await expect(store.get("..@1")).rejects.toThrow(ReinsError);
    await expect(store.get("support_bot@..")).rejects.toThrow(ReinsError);
  });

  it("resolves directories with forward slashes on any platform", async () => {
    const forwardSlashes = FIXTURE_PROMPTS.split(path.sep).join("/");
    const store = gitPrompts({ dir: forwardSlashes });
    const prompt = await store.get("support_bot@2");
    expect(prompt.text).toContain("improved support bot");
  });

  it("resolves Windows-style backslash and drive-letter directories", { skip: process.platform !== "win32" }, async () => {
    const backslashes = FIXTURE_PROMPTS.replaceAll("/", "\\");
    expect(backslashes).toMatch(/^[A-Za-z]:\\/);
    const store = gitPrompts({ dir: backslashes });
    const prompt = await store.get("greeter@1");
    expect(prompt.text).toContain("Hello {{name}}");
  });

  it("requires a dir option", () => {
    expect(() => gitPrompts({ dir: "" })).toThrow(ReinsError);
  });
});
