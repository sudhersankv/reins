import { readFile } from "node:fs/promises";
import path from "node:path";
import { ReinsError } from "./errors.js";
import type { Prompt, PromptStore } from "./types.js";

/** Thrown when a prompt ref points to a file that does not exist in a git prompt store. */
export class PromptNotFoundError extends ReinsError {
  constructor(
    public readonly ref: string,
    message?: string,
  ) {
    super(message ?? `Prompt "${ref}" was not found in the prompt store`);
    this.name = "PromptNotFoundError";
  }
}

const SAFE_SEGMENT = /^[A-Za-z0-9._-]+$/;

function safeSegment(segment: string, kind: string, ref: string): string {
  if (!SAFE_SEGMENT.test(segment) || segment === "." || segment.includes("..")) {
    throw new ReinsError(
      `Invalid ${kind} "${segment}" in prompt ref "${ref}": only letters, digits, dot, dash and underscore are allowed`,
    );
  }
  return segment;
}

/** Parse a prompt ref `name@version` into its parts, rejecting path-unsafe segments. */
export function parsePromptRef(ref: string): { name: string; version: string } {
  const at = ref.lastIndexOf("@");
  if (at <= 0 || at === ref.length - 1 || ref.indexOf("@") !== at) {
    throw new ReinsError(`Invalid prompt ref "${ref}": expected the form name@version`);
  }
  const name = safeSegment(ref.slice(0, at), "prompt name", ref);
  const version = safeSegment(ref.slice(at + 1), "prompt version", ref);
  return { name, version };
}

const VAR_PATTERN = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

export interface RenderOptions {
  /** Throw on missing variables when true, render them as empty strings when false. */
  strict?: boolean;
}

/** Default render strictness: strict everywhere except production. */
export function defaultStrictRender(): boolean {
  return process.env.NODE_ENV !== "production";
}

/**
 * Replace `{{variable}}` placeholders in `text`. A missing variable throws when strict
 * (the default outside production) and renders as an empty string otherwise.
 */
export function renderPrompt(
  text: string,
  vars: Record<string, unknown>,
  opts?: RenderOptions,
): string {
  const strict = opts?.strict ?? defaultStrictRender();
  return text.replace(VAR_PATTERN, (_match, name: string) => {
    if (Object.prototype.hasOwnProperty.call(vars, name)) {
      return String(vars[name]);
    }
    if (strict) {
      throw new ReinsError(
        `Missing prompt variable "{{${name}}}" — pass it to prompt.render(vars) or disable strictRender`,
      );
    }
    return "";
  });
}

/**
 * A prompt store backed by files: `<dir>/<name>/<version>.md` for a ref `name@version`.
 * Contents are cached in memory after the first read. Paths are joined with `node:path`, so
 * both `/` and `\` separators work on every platform.
 */
export function gitPrompts(opts: { dir: string }): PromptStore {
  if (!opts || typeof opts.dir !== "string" || opts.dir.length === 0) {
    throw new ReinsError("gitPrompts requires a `dir` option");
  }
  const baseDir = path.resolve(opts.dir);
  const cache = new Map<string, Promise<Prompt>>();

  async function load(ref: string): Promise<Prompt> {
    const { name, version } = parsePromptRef(ref);
    const file = path.resolve(baseDir, name, `${version}.md`);
    if (!file.startsWith(baseDir + path.sep)) {
      // Belt and braces: safeSegment already rejects traversal, never resolve outside baseDir.
      throw new ReinsError(`Prompt ref "${ref}" resolves outside the prompt directory`);
    }
    let text: string;
    try {
      text = await readFile(file, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        throw new PromptNotFoundError(ref, `Prompt file not found for ref "${ref}": ${file}`);
      }
      throw err;
    }
    return { ref, text };
  }

  return {
    get(ref: string): Promise<Prompt> {
      const cached = cache.get(ref);
      if (cached) {
        return cached;
      }
      const pending = load(ref);
      cache.set(ref, pending);
      // Do not cache failures forever: a file added later should become loadable.
      pending.catch(() => cache.delete(ref));
      return pending;
    },
  };
}
