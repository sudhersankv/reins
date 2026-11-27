import { z } from "zod";

/** Prompt ref shape: `name@version`, no whitespace, exactly one separating `@`. */
export const PROMPT_REF_PATTERN = /^[^\s@]+@[^\s@]+$/;

/**
 * AIConfigValue v1 (SPEC §3). Every Flagsmith value for an `ai_*` feature — the control value and
 * each multivariate option — is a JSON string matching this schema.
 */
export const aiConfigValueSchema = z.object({
  /** Schema version. Must be 1. */
  reins: z.literal(1),
  /** Must equal the multivariate option key (Experimentation attributes exposures by key). */
  variant: z.string().min(1),
  /** `provider/model-id`, free-form. */
  model: z.string().min(1),
  /** Prompt ref `name@version`. Inline prompt text is not allowed in v1. */
  prompt: z.string().regex(PROMPT_REF_PATTERN, "prompt must be a ref like name@version"),
  /** Model parameters, passed through untouched. */
  params: z.record(z.string(), z.unknown()).optional(),
});

export type AIConfigValue = z.infer<typeof aiConfigValueSchema>;

export type ParseAIConfigResult =
  | { ok: true; value: AIConfigValue }
  | { ok: false; error: string };

/**
 * Validate a raw flag value against AIConfigValue v1. Accepts a JSON string or an already-parsed
 * object. Never throws: invalid input returns `{ ok: false, error }` so callers can fall back to
 * code defaults with a warning.
 */
export function parseAIConfigValue(raw: unknown): ParseAIConfigResult {
  let candidate: unknown = raw;
  if (typeof raw === "string") {
    try {
      candidate = JSON.parse(raw);
    } catch {
      return { ok: false, error: "value is not valid JSON" };
    }
  }
  const parsed = aiConfigValueSchema.safeParse(candidate);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    return { ok: false, error: detail };
  }
  return { ok: true, value: parsed.data };
}
