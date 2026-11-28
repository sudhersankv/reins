/**
 * Central place for every environment variable the example reads.
 * Nothing here prints or returns secrets; setup-flags only reports which are missing.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

/** Absolute paths, independent of the process cwd. */
export const paths = {
  root: path.resolve(here, ".."),
  prompts: path.resolve(here, "..", "prompts"),
  faq: path.resolve(here, "..", "data", "faq.json"),
};

export const PRODUCT = "Acme Cloud";

/** Model ids used in code defaults and by setup-flags. Overridable so live mode can use real ids. */
export const CONTROL_MODEL = process.env.SUPPORT_BOT_CONTROL_MODEL ?? "acme/cloud-large";
export const CANDIDATE_MODEL = process.env.SUPPORT_BOT_CANDIDATE_MODEL ?? "acme/cloud-small";

export const env = {
  /** mock (default, zero keys needed) or live (OpenAI-compatible endpoint). */
  llmMode: (process.env.LLM_MODE ?? "mock").toLowerCase(),
  llmBaseUrl: process.env.LLM_BASE_URL ?? "",
  llmApiKey: process.env.LLM_API_KEY ?? "",
  llmTimeoutMs: Number(process.env.LLM_TIMEOUT_MS ?? 30_000),

  /** Server-side key. Falls back to the dev-environment key WS1 provisions in .env.local. */
  flagsmithServerKey:
    process.env.FLAGSMITH_SERVER_KEY ?? process.env.FLAGSMITH_ENV_DEV_SERVER_KEY ?? "",
  flagsmithApiUrl: process.env.FLAGSMITH_API_URL ?? "",
  flagsmithEventsUrl: process.env.FLAGSMITH_EVENTS_URL ?? "",

  collectorUrl: process.env.REINS_COLLECTOR_URL ?? "",
  collectorKey: process.env.REINS_COLLECTOR_KEY ?? "",

  langfuseBaseUrl: process.env.LANGFUSE_BASE_URL ?? "",
  langfusePublicKey: process.env.LANGFUSE_PUBLIC_KEY ?? "",
  langfuseSecretKey: process.env.LANGFUSE_SECRET_KEY ?? "",
  /** Prompt store selection: "git" (default) or "langfuse" (Langfuse versions, git fallback). */
  promptStore: (process.env.PROMPT_STORE ?? "git").toLowerCase(),

  /** Fraction of v2 ("from memory") answers the mock confidently garbles. */
  mockDegradeRate: Number(process.env.MOCK_DEGRADE_RATE ?? 0.45),
  /** Wall-clock scale for simulated latency: 1 = real time, 0 = no sleep. */
  mockSleepScale: Number(process.env.MOCK_SLEEP_SCALE ?? 1),
  mockSeed: Number(process.env.MOCK_SEED ?? 42),
} as const;

export function requireLiveLlmEnv(): { baseUrl: string; apiKey: string } {
  if (!env.llmBaseUrl || !env.llmApiKey) {
    throw new Error(
      "LLM_MODE=live needs LLM_BASE_URL and LLM_API_KEY (or use LLM_MODE=mock, the default)",
    );
  }
  return { baseUrl: env.llmBaseUrl, apiKey: env.llmApiKey };
}
