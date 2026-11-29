/**
 * The two AIConfigValue v1 payloads for `ai_support_bot` (SPEC §3), shared by
 * setup-flags (writes them to Flagsmith) and reins-client (--force-variant demo aid).
 *
 * `control` is the RESERVED variant key Flagsmith Experimentation uses for the control
 * value (SPEC §9 Q1) — never create an mv option with that key. `candidate` is the
 * multivariate option key.
 */
import { CANDIDATE_MODEL, CONTROL_MODEL } from "./env.js";

export interface AIConfigValueV1 {
  reins: 1;
  variant: string;
  model: string;
  prompt: string;
  params: Record<string, unknown>;
}

export function controlValue(): AIConfigValueV1 {
  return {
    reins: 1,
    variant: "control",
    model: CONTROL_MODEL,
    prompt: "support_bot@1",
    // No `temperature`: the live gateway's claude-sonnet-5-5 rejects that parameter.
    params: { max_tokens: 500 },
  };
}

export function candidateValue(): AIConfigValueV1 {
  return {
    reins: 1,
    variant: "candidate",
    model: CANDIDATE_MODEL,
    prompt: "support_bot@2",
    params: { max_tokens: 120 },
  };
}

/**
 * The Track 01 experiment arm: concise but GROUNDED. Same large model and KB context as
 * control; the prompt demands ≤3 sentences and params shrink the retrieval window
 * (`context_k: 1`) and output budget — the cost lever being tested.
 */
export function conciseValue(): AIConfigValueV1 {
  return {
    reins: 1,
    variant: "concise",
    model: CONTROL_MODEL,
    prompt: "support_bot@3",
    params: { max_tokens: 180, context_k: 1 },
  };
}

export const VARIANTS = ["control", "candidate", "concise"] as const;
export type VariantName = (typeof VARIANTS)[number];

export function valueForVariant(variant: VariantName): AIConfigValueV1 {
  if (variant === "candidate") return candidateValue();
  if (variant === "concise") return conciseValue();
  return controlValue();
}
