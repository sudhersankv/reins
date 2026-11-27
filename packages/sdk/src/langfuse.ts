import { errMessage } from "./batch.js";
import { ReinsError } from "./errors.js";
import { PromptNotFoundError } from "./prompt.js";
import type { Logger, Prompt, PromptStore } from "./types.js";

/** Shared Langfuse connection settings. Works against Langfuse Cloud or a self-hosted instance. */
export interface LangfuseConnection {
  /** e.g. "https://cloud.langfuse.com" (EU, default) or "https://langfuse.example.com". */
  baseUrl?: string;
  publicKey: string;
  secretKey: string;
}

const DEFAULT_BASE_URL = "https://cloud.langfuse.com";

export function langfuseBaseUrl(baseUrl?: string): string {
  return (baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
}

/** HTTP Basic auth header value for Langfuse public/secret key pairs. */
export function langfuseAuthHeader(conn: LangfuseConnection): string {
  return `Basic ${Buffer.from(`${conn.publicKey}:${conn.secretKey}`, "utf8").toString("base64")}`;
}

function requireKeys(conn: LangfuseConnection, what: string): void {
  if (typeof conn.publicKey !== "string" || conn.publicKey.length === 0) {
    throw new ReinsError(`${what} requires a Langfuse publicKey`);
  }
  if (typeof conn.secretKey !== "string" || conn.secretKey.length === 0) {
    throw new ReinsError(`${what} requires a Langfuse secretKey`);
  }
}

interface LangfuseChatMessage {
  role?: string;
  content?: string;
  type?: string | null;
  name?: string;
}

/**
 * Flatten a Langfuse chat prompt into the single `text` our Prompt contract uses:
 * one `<role>:\n<content>` block per message, `[placeholder: <name>]` for Langfuse
 * placeholder messages. `{{variable}}` placeholders inside contents stay intact for
 * `prompt.render(vars)`.
 */
export function chatMessagesToText(messages: LangfuseChatMessage[]): string {
  const blocks: string[] = [];
  for (const message of messages) {
    if (typeof message.content === "string" && typeof message.role === "string") {
      blocks.push(`${message.role}:\n${message.content}`);
    } else if (typeof message.name === "string") {
      blocks.push(`[placeholder: ${message.name}]`);
    } else {
      blocks.push(JSON.stringify(message));
    }
  }
  return blocks.join("\n\n");
}

/** Parse `name@version` (or `name@label`). Unlike the git store, names may contain "/" (folders). */
function parseLangfuseRef(ref: string): { name: string; versionOrLabel: string } {
  const at = ref.lastIndexOf("@");
  if (at <= 0 || at === ref.length - 1 || ref.indexOf("@") !== at) {
    throw new ReinsError(`Invalid prompt ref "${ref}": expected the form name@version`);
  }
  const name = ref.slice(0, at);
  const versionOrLabel = ref.slice(at + 1);
  if (/\s/.test(name) || /\s/.test(versionOrLabel)) {
    throw new ReinsError(`Invalid prompt ref "${ref}": whitespace is not allowed`);
  }
  return { name, versionOrLabel };
}

export interface LangfusePromptsOptions extends LangfuseConnection {
  /** Prompt cache TTL in milliseconds. Default 60 000; 0 disables caching. */
  cacheTtlMs?: number;
  requestTimeoutMs?: number;
  fetch?: typeof fetch;
}

/**
 * A prompt store backed by Langfuse Prompt Management: `name@3` fetches version 3,
 * `name@production` fetches the label. Text prompts come back as-is; chat prompts are flattened
 * with {@link chatMessagesToText}. Prompts carry their Langfuse name/version so tracing can link
 * generations. Results are cached for `cacheTtlMs`; failures throw so the caller (chain or the
 * facade's default fallback) can degrade gracefully.
 */
export function langfusePrompts(opts: LangfusePromptsOptions): PromptStore {
  requireKeys(opts, "langfusePrompts");
  const base = langfuseBaseUrl(opts.baseUrl);
  const auth = langfuseAuthHeader(opts);
  const fetchImpl = opts.fetch ?? fetch;
  const ttl = opts.cacheTtlMs ?? 60_000;
  const timeoutMs = opts.requestTimeoutMs ?? 10_000;
  const cache = new Map<string, { expiresAt: number; promise: Promise<Prompt> }>();

  async function load(ref: string): Promise<Prompt> {
    const { name, versionOrLabel } = parseLangfuseRef(ref);
    const query = /^\d+$/.test(versionOrLabel)
      ? `version=${versionOrLabel}`
      : `label=${encodeURIComponent(versionOrLabel)}`;
    const url = `${base}/api/public/v2/prompts/${encodeURIComponent(name)}?${query}`;
    let response: Response;
    try {
      response = await fetchImpl(url, {
        headers: { Authorization: auth, Accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new Error(`Langfuse prompt fetch failed for "${ref}": ${errMessage(err)}`);
    }
    if (response.status === 404) {
      throw new PromptNotFoundError(ref, `Langfuse prompt "${ref}" was not found (404)`);
    }
    if (!response.ok) {
      throw new Error(`Langfuse prompt fetch for "${ref}" returned status ${response.status}`);
    }
    const body = (await response.json()) as {
      type?: string;
      prompt?: unknown;
      name?: string;
      version?: number;
    };
    if (typeof body.name !== "string" || typeof body.version !== "number") {
      throw new Error(`Langfuse prompt "${ref}" returned an unexpected payload`);
    }
    const text =
      body.type === "chat"
        ? chatMessagesToText((body.prompt ?? []) as LangfuseChatMessage[])
        : String(body.prompt ?? "");
    return { ref, text, langfuse: { name: body.name, version: body.version } };
  }

  return {
    get(ref: string): Promise<Prompt> {
      if (ttl <= 0) {
        return load(ref);
      }
      const cached = cache.get(ref);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.promise;
      }
      const promise = load(ref);
      cache.set(ref, { expiresAt: Date.now() + ttl, promise });
      // Failures are not cached: the next get() retries.
      promise.catch(() => {
        if (cache.get(ref)?.promise === promise) {
          cache.delete(ref);
        }
      });
      return promise;
    },
  };
}

/**
 * Fall back from a primary prompt store to a secondary one when the primary errors — e.g.
 * `chainPrompts(langfusePrompts({...}), gitPrompts({ dir: "./prompts" }))` keeps serving prompts
 * from git while Langfuse is down. Fallback errors propagate.
 */
export function chainPrompts(
  primary: PromptStore,
  fallback: PromptStore,
  opts?: { logger?: Logger },
): PromptStore {
  return {
    async get(ref: string): Promise<Prompt> {
      try {
        return await primary.get(ref);
      } catch (err) {
        opts?.logger?.warn(
          `reins: primary prompt store failed for "${ref}"; using the fallback store: ${errMessage(err)}`,
        );
        return fallback.get(ref);
      }
    },
  };
}
