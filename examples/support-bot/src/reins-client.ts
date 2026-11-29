/**
 * Builds the Reins client from environment variables.
 *
 * Zero-key quickstart: when FLAGSMITH_SERVER_KEY is unset (or --offline / REINS_OFFLINE=1
 * is given) we inject an offline flag source (flag disabled) instead of pointing the SDK
 * at a dead URL — the bot runs on its code defaults with no noisy network warnings.
 * Set the key and the same code evaluates the real `ai_support_bot` multivariate flag.
 *
 * DEMO AID: forceVariant ("control" | "candidate") injects a static flag source that
 * always serves that variant. It bypasses Flagsmith entirely — use it to rehearse the
 * hero moment offline, never to measure the real system.
 */
import {
  chainPrompts,
  createReins,
  gitPrompts,
  langfusePrompts,
  NullEventSink,
  type FlagSource,
  type Logger,
  type Reins,
} from "reins";
import { env, paths } from "./env.js";
import { controlValue, valueForVariant, type AIConfigValueV1, type VariantName } from "./variants.js";

const defaultValue = controlValue();

export const SUPPORT_BOT_DEFAULT = {
  model: defaultValue.model,
  prompt: defaultValue.prompt,
  params: defaultValue.params,
} as const;

/** FlagSource that always reports "flag disabled" → code defaults, no network. */
const offlineFlagSource: FlagSource = {
  async evaluate() {
    return { enabled: false, value: null, inExperiment: false };
  },
  recordExposure() {
    // nothing to record offline
  },
};

/** FlagSource that always serves one fixed variant. DEMO AID — bypasses Flagsmith. */
function staticFlagSource(value: AIConfigValueV1): FlagSource {
  return {
    async evaluate() {
      return {
        enabled: true,
        value: JSON.stringify(value),
        inExperiment: false,
        variantKey: value.variant,
      };
    },
    recordExposure() {
      // no experiment in demo-aid mode
    },
  };
}

export interface ReinsFromEnvOptions {
  logger?: Logger;
  /** --offline / REINS_OFFLINE=1: never touch the network. */
  offline?: boolean;
  /** DEMO AID: always serve this variant, bypassing Flagsmith. */
  forceVariant?: VariantName;
}

// ---------------------------------------------------------------------------
// Langfuse wiring (pure, exported for tests)
// ---------------------------------------------------------------------------

export interface LangfusePlan {
  /** Send OTLP traces + quality scores to Langfuse. */
  tracing: boolean;
  /** "chain" = Langfuse prompt versions with git fallback; "git" = files only. */
  promptStore: "chain" | "git";
  /** Human-readable notes about degraded choices (missing keys, offline, typos). */
  notes: string[];
}

/** Decide the Langfuse wiring from env-shaped inputs. No I/O — unit-testable. */
export function planLangfuse(input: {
  offline: boolean;
  promptStoreEnv: string;
  baseUrl: string;
  publicKey: string;
  secretKey: string;
}): LangfusePlan {
  const keysPresent =
    input.baseUrl.length > 0 && input.publicKey.length > 0 && input.secretKey.length > 0;
  const anyKeySet = input.baseUrl.length > 0 || input.publicKey.length > 0 || input.secretKey.length > 0;
  const notes: string[] = [];

  let tracing = false;
  if (!input.offline && keysPresent) {
    tracing = true;
  } else if (!input.offline && anyKeySet) {
    notes.push("LANGFUSE_* partially set — tracing disabled");
  }

  let promptStore: "chain" | "git" = "git";
  if (input.promptStoreEnv === "langfuse") {
    if (!input.offline && keysPresent) {
      promptStore = "chain";
    } else {
      notes.push(
        `PROMPT_STORE=langfuse but ${input.offline ? "--offline is set" : "LANGFUSE_* is incomplete"} — using git prompts`,
      );
    }
  } else if (input.promptStoreEnv !== "git") {
    notes.push(`unknown PROMPT_STORE "${input.promptStoreEnv}" — using git prompts`);
  }
  return { tracing, promptStore, notes };
}

const DESIRED_KEYS = ["support_bot", "live_demo"] as const;

export function createReinsFromEnv(opts: ReinsFromEnvOptions = {}): Reins {
  const offline = opts.offline === true || process.env.REINS_OFFLINE === "1";
  const logger = opts.logger ?? console;

  const lf = planLangfuse({
    offline,
    promptStoreEnv: env.promptStore,
    baseUrl: env.langfuseBaseUrl,
    publicKey: env.langfusePublicKey,
    secretKey: env.langfuseSecretKey,
  });
  for (const note of lf.notes) logger.warn(`support-bot: ${note}`);
  // Printed once per process (the factory is called once per CLI run).
  logger.info(
    lf.promptStore === "chain"
      ? "support-bot: prompt store = langfuse (versions from Langfuse, git fallback)"
      : "support-bot: prompt store = git",
  );

  const common = {
    prompts:
      lf.promptStore === "chain"
        ? chainPrompts(
            langfusePrompts({
              baseUrl: env.langfuseBaseUrl,
              publicKey: env.langfusePublicKey,
              secretKey: env.langfuseSecretKey,
            }),
            gitPrompts({ dir: paths.prompts }),
          )
        : gitPrompts({ dir: paths.prompts }),
    defaults: Object.fromEntries(
      DESIRED_KEYS.map((key) => [
        key,
        {
          model: SUPPORT_BOT_DEFAULT.model,
          prompt: SUPPORT_BOT_DEFAULT.prompt,
          params: { ...SUPPORT_BOT_DEFAULT.params },
        },
      ]),
    ),
    environment: "development",
    logger,
    ...(env.collectorUrl && !offline
      ? { collector: { url: env.collectorUrl, ...(env.collectorKey ? { apiKey: env.collectorKey } : {}) } }
      : {}),
    ...(lf.tracing
      ? {
          langfuse: {
            baseUrl: env.langfuseBaseUrl,
            publicKey: env.langfusePublicKey,
            secretKey: env.langfuseSecretKey,
          },
        }
      : {}),
  };

  if (opts.forceVariant !== undefined) {
    return createReins({
      ...common,
      flagSource: staticFlagSource(valueForVariant(opts.forceVariant)),
      eventSink: new NullEventSink(),
    });
  }

  if (offline || !env.flagsmithServerKey) {
    return createReins({ ...common, flagSource: offlineFlagSource, eventSink: new NullEventSink() });
  }

  return createReins({
    ...common,
    flagsmith: {
      environmentKey: env.flagsmithServerKey,
      ...(env.flagsmithApiUrl ? { apiUrl: env.flagsmithApiUrl } : {}),
      ...(env.flagsmithEventsUrl ? { eventsUrl: env.flagsmithEventsUrl } : {}),
    },
  });
}
