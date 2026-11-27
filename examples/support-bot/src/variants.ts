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
    params: { temperature: 0.2, max_tokens: 500 },
  };
}

export function candidateValue(): AIConfigValueV1 {
  return {
    reins: 1,
    variant: "candidate",
    model: CANDIDATE_MODEL,
    prompt: "support_bot@2",
    params: { temperature: 0.5, max_tokens: 120 },
  };
}

export const VARIANTS = ["control", "candidate"] as const;
export type VariantName = (typeof VARIANTS)[number];

export function valueForVariant(variant: VariantName): AIConfigValueV1 {
  return variant === "candidate" ? candidateValue() : controlValue();
}
