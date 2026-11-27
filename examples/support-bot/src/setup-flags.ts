/**
 * Idempotently creates/verifies the `ai_support_bot` multivariate feature on your Flagsmith
 * instance, following SPEC §3:
 *
 *   - control value  = grounded default AIConfigValue JSON (large model, support_bot@1),
 *                      variant key "control" (reserved by Flagsmith, SPEC §9 Q1)
 *   - mv option      = key "candidate", lean JSON (small model, support_bot@2), weight 0
 *   - tag "ai-config" when the instance supports tags (best effort)
 *   - Development environment candidate weight pinned to 0
 *
 * Safety rules (review item 4):
 *   - refuses to touch any environment not named "Development" unless `--env <name>` is
 *     passed explicitly and matches the environment the key resolves to;
 *   - never flips `enabled` on an existing feature state;
 *   - never resets a non-zero candidate weight (a rollout may be in progress) — it logs
 *     and leaves the weights alone;
 *   - never prints secrets.
 *
 * Required env (from repo-root .env.local or the shell):
 *   FLAGSMITH_ADMIN_API_KEY   organisation API token (Authorization: Api-Key ...)
 *   FLAGSMITH_PROJECT_ID      numeric project id
 *   FLAGSMITH_ENV_DEV_CLIENT_KEY (or FLAGSMITH_ENVIRONMENT_KEY) — the environment's api_key
 * Optional:
 *   FLAGSMITH_API_URL         default http://localhost:8000/api/v1/
 *
 * Missing configuration prints what is needed and exits 0 (safe to run anywhere).
 */
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { candidateValue, controlValue } from "./variants.js";

const FEATURE_NAME = "ai_support_bot";
const TAG_LABEL = "ai-config";
const SAFE_ENVIRONMENT = "Development";

const controlJson = JSON.stringify(controlValue());
const candidateJson = JSON.stringify(candidateValue());

const adminKey = process.env.FLAGSMITH_ADMIN_API_KEY ?? "";
const projectId = process.env.FLAGSMITH_PROJECT_ID ?? "";
const environmentKey =
  process.env.FLAGSMITH_ENVIRONMENT_KEY ?? process.env.FLAGSMITH_ENV_DEV_CLIENT_KEY ?? "";
const apiUrl = (process.env.FLAGSMITH_API_URL ?? "http://localhost:8000/api/v1/").replace(
  /\/?$/,
  "/",
);

// ---------------------------------------------------------------------------
// Pure planning (exported for tests) — decides every change before any call.
// ---------------------------------------------------------------------------

export interface PlanInput {
  /** Name of the environment the api key resolves to (fetched from the API). */
  envName: string;
  /** Explicit `--env <name>` consent, when given. */
  allowedEnvName?: string | undefined;
  featureExists: boolean;
  initialValue?: string | null | undefined;
  option?: { key?: string | null; string_value?: string | null } | undefined;
  /** Development feature state, when the feature exists in this environment. */
  featureState?:
    | {
        feature_state_value?: unknown;
        /** Current candidate weight, or undefined when no mv value row exists. */
        candidateWeight: number | undefined;
      }
    | undefined;
}

export interface SetupPlan {
  /** When set: print it and exit 1 without changing anything. */
  refuse?: string;
  createFeature: boolean;
  /** The project-level initial_value is stale (create-time-only field; note only). */
  staleInitialValueNote: boolean;
  createOption: boolean;
  updateOption: boolean;
  repairControlValue: boolean;
  pinWeight: boolean;
  /** Human note about the weight decision (e.g. rollout in progress). */
  weightNote?: string;
  /** Human note about the feature state (e.g. none found). */
  stateNote?: string;
}

export function planSetup(input: PlanInput): SetupPlan {
  const plan: SetupPlan = {
    createFeature: !input.featureExists,
    staleInitialValueNote: false,
    createOption: false,
    updateOption: false,
    repairControlValue: false,
    pinWeight: false,
  };

  // Environment guard: only Development unless explicitly consented with --env <name>.
  if (input.envName !== SAFE_ENVIRONMENT) {
    if (input.allowedEnvName === undefined) {
      plan.refuse =
        `the configured environment is "${input.envName}", not "${SAFE_ENVIRONMENT}". ` +
        `Re-run with --env "${input.envName}" to proceed explicitly.`;
      return plan;
    }
    if (input.allowedEnvName !== input.envName) {
      plan.refuse =
        `--env says "${input.allowedEnvName}" but the key resolves to "${input.envName}". Refusing.`;
      return plan;
    }
  }

  if (!input.featureExists) {
    // Creation sets the control value and the option (weight 0) in one go; environment
    // default states are auto-created from these defaults.
    plan.createOption = true;
    return plan;
  }

  plan.staleInitialValueNote = input.initialValue !== controlJson;

  if (!input.option) {
    plan.createOption = true;
  } else if (input.option.key !== "candidate" || input.option.string_value !== candidateJson) {
    plan.updateOption = true;
  }

  if (!input.featureState) {
    plan.stateNote = "no feature state found in this environment — skipping value/weight checks";
    return plan;
  }

  plan.repairControlValue = input.featureState.feature_state_value !== controlJson;

  const weight = input.featureState.candidateWeight;
  if (weight === undefined) {
    plan.pinWeight = true; // no row yet: create it at 0
  } else if (weight === 0) {
    // already pinned
  } else {
    plan.weightNote =
      `candidate weight is ${weight}% (a rollout may be in progress) — leaving weights alone`;
  }
  return plan;
}

// ---------------------------------------------------------------------------
// Execution
// ---------------------------------------------------------------------------

function printMissingAndExit(): void {
  const missing: string[] = [];
  if (!adminKey) missing.push("FLAGSMITH_ADMIN_API_KEY  (organisation API token, Organisation Settings page)");
  if (!projectId) missing.push("FLAGSMITH_PROJECT_ID      (numeric id, in the project settings / URL)");
  if (!environmentKey)
    missing.push("FLAGSMITH_ENV_DEV_CLIENT_KEY (or FLAGSMITH_ENVIRONMENT_KEY — the environment's api_key)");
  if (missing.length === 0) return;
  console.log("setup-flags: missing configuration — nothing was changed.\n");
  console.log("Set these in the repo-root .env.local (or your shell) and re-run:");
  for (const m of missing) console.log(`  ${m}`);
  console.log(`\nOptional: FLAGSMITH_API_URL (currently defaulting to ${apiUrl})`);
  process.exit(0);
}

class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${apiUrl}${path}`, {
    method,
    headers: {
      authorization: `Api-Key ${adminKey}`,
      "content-type": "application/json",
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new ApiError(res.status, `${method} ${path} -> HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
  return (text ? JSON.parse(text) : {}) as T;
}

interface Page<T> {
  results?: T[];
  next?: string | null;
}

/** GET a (possibly paginated) list endpoint, following `next` for a few pages. */
async function apiList<T>(path: string): Promise<T[]> {
  const out: T[] = [];
  let url: string | null = path;
  for (let page = 0; page < 10 && url !== null; page++) {
    const data: Page<T> | T[] = await api("GET", url);
    if (Array.isArray(data)) {
      out.push(...data);
      break;
    }
    out.push(...(data.results ?? []));
    url = data.next ?? null;
    // `next` is absolute; reduce it back to a path+query against apiUrl.
    if (url !== null && url.startsWith(apiUrl)) url = url.slice(apiUrl.length);
  }
  return out;
}

interface Feature {
  id: number;
  name: string;
  type?: string;
  initial_value?: string | null;
  tags?: number[];
}

interface MvOption {
  id: number;
  key?: string | null;
  string_value?: string | null;
  default_percentage_allocation?: number;
}

interface FeatureStateValue {
  id: number;
  multivariate_feature_option: number;
  percentage_allocation: number;
}

async function ensureTag(): Promise<number | null> {
  try {
    const tags = await apiList<{ id: number; label: string }>(
      `projects/${projectId}/tags/?search=${TAG_LABEL}`,
    );
    const existing = tags.find((t) => t.label === TAG_LABEL);
    if (existing) return existing.id;
    const created = await api<{ id: number }>("POST", `projects/${projectId}/tags/`, {
      label: TAG_LABEL,
      color: "#3b82f6",
      description: "Marks a Flagsmith feature as a Reins AI config (SPEC §3).",
      project: Number(projectId),
    });
    return created.id;
  } catch (err) {
    console.warn(`tag "${TAG_LABEL}" skipped: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

async function main(): Promise<void> {
  const args = parseArgs({
    options: {
      env: { type: "string" },
      offline: { type: "boolean", default: false },
    },
    strict: true,
  });
  const allowedEnvName = args.values.env;
  const offline = args.values.offline || process.env.REINS_OFFLINE === "1";

  printMissingAndExit();
  if (offline) {
    console.log("setup-flags: --offline set — nothing to do (Flagsmith is not touched).");
    return;
  }
  console.log(`Setting up ${FEATURE_NAME} on ${apiUrl} (project ${projectId})`);

  // Environment guard input: resolve the key to an environment name.
  const envInfo = await api<{ id: number; name?: string }>("GET", `environments/${environmentKey}/`);
  const envName = envInfo.name ?? "(unnamed)";

  // Observe current state.
  const features = await apiList<Feature>(`projects/${projectId}/features/?search=${FEATURE_NAME}`);
  const feature = features.find((f) => f.name === FEATURE_NAME);
  let option: MvOption | undefined;
  let featureState: PlanInput["featureState"];
  let featureStateId: number | undefined;
  let featureStateRows: FeatureStateValue[] = [];

  if (feature) {
    const options = await apiList<MvOption>(`projects/${projectId}/features/${feature.id}/mv-options/`);
    option = options.find((o) => o.key === "candidate") ?? options[0];
    const states = await apiList<{ id: number }>(
      `environments/${environmentKey}/featurestates/?feature_name=${FEATURE_NAME}`,
    );
    const state = states[0];
    if (state) {
      featureStateId = state.id;
      const detail = await api<{
        feature_state_value?: unknown;
        multivariate_feature_state_values?: FeatureStateValue[];
      }>("GET", `environments/${environmentKey}/featurestates/${state.id}/`);
      featureStateRows = detail.multivariate_feature_state_values ?? [];
      const candidateOptionId = option?.id;
      featureState = {
        feature_state_value: detail.feature_state_value,
        candidateWeight:
          candidateOptionId !== undefined
            ? featureStateRows.find((v) => v.multivariate_feature_option === candidateOptionId)
                ?.percentage_allocation
            : undefined,
      };
    }
  }

  const plan = planSetup({
    envName,
    allowedEnvName,
    featureExists: feature !== undefined,
    initialValue: feature?.initial_value,
    option,
    featureState,
  });

  if (plan.refuse) {
    console.error(`setup-flags: refusing — ${plan.refuse}`);
    process.exit(1);
  }

  // Execute the plan.
  let tagId: number | null = null;
  let resolvedFeature = feature;
  if (plan.createFeature) {
    tagId = await ensureTag();
    resolvedFeature = await api<Feature>("POST", `projects/${projectId}/features/`, {
      name: FEATURE_NAME,
      type: "MULTIVARIATE",
      default_enabled: true,
      initial_value: controlJson,
      description:
        "Reins AI config for the support bot example. Values are AIConfigValue v1 JSON (SPEC §3); " +
        "the control value is the grounded default, the 'candidate' option starts at weight 0.",
      ...(tagId !== null ? { tags: [tagId] } : {}),
    });
    console.log(`created feature ${FEATURE_NAME} (id ${resolvedFeature.id})`);
  } else {
    console.log(`feature ${FEATURE_NAME} already exists (id ${(resolvedFeature as Feature).id}) — reusing`);
    if (plan.staleInitialValueNote) {
      console.log(
        "note: project-level initial_value is stale (create-time-only field); " +
          "the environment value is checked below",
      );
    }
  }
  const featureId = (resolvedFeature as Feature).id;

  let resolvedOption = option;
  if (plan.createOption) {
    resolvedOption = await api<MvOption>("POST", `projects/${projectId}/features/${featureId}/mv-options/`, {
      feature: featureId,
      type: "unicode",
      string_value: candidateJson,
      default_percentage_allocation: 0,
      key: "candidate",
    });
    console.log(`created candidate option (id ${resolvedOption.id}, key "candidate", weight 0)`);
  } else if (plan.updateOption && resolvedOption) {
    // PATCH 500s on this endpoint (gotcha #2) — PUT the full body instead.
    await api("PUT", `projects/${projectId}/features/${featureId}/mv-options/${resolvedOption.id}/`, {
      type: "unicode",
      feature: featureId,
      string_value: candidateJson,
      default_percentage_allocation: resolvedOption.default_percentage_allocation ?? 0,
      key: "candidate",
    });
    console.log(`candidate option (id ${resolvedOption.id}) value/key refreshed`);
  } else if (resolvedOption) {
    console.log(`candidate option already present (id ${resolvedOption.id}) — unchanged`);
  }

  if (plan.stateNote) {
    console.log(`note: ${plan.stateNote}`);
  }
  if (plan.weightNote) {
    console.log(`note: ${plan.weightNote}`);
  }

  if ((plan.repairControlValue || plan.pinWeight) && featureStateId !== undefined) {
    await api("PUT", `environments/${environmentKey}/featurestates/${featureStateId}/`, {
      feature: featureId,
      // `enabled` intentionally omitted: never flip an existing feature's enabled state.
      ...(plan.repairControlValue ? { feature_state_value: controlJson } : {}),
      ...(plan.pinWeight && resolvedOption
        ? {
            multivariate_feature_state_values: [
              // Existing rows keep their ids and allocations (omitting a row would delete it;
              // including a row without its id tries to create a duplicate — gotcha #5).
              ...featureStateRows.map((row) => ({
                id: row.id,
                multivariate_feature_option: row.multivariate_feature_option,
                percentage_allocation: row.percentage_allocation,
              })),
              { multivariate_feature_option: resolvedOption.id, percentage_allocation: 0 },
            ],
          }
        : {}),
    });
    console.log(
      `environment feature state ${featureStateId}: ${[
        plan.repairControlValue ? "control value refreshed" : "",
        plan.pinWeight ? "candidate weight pinned to 0%" : "",
      ]
        .filter(Boolean)
        .join(", ")}`,
    );
  } else if (featureStateId !== undefined && !plan.weightNote && !plan.stateNote) {
    console.log(`environment feature state ${featureStateId}: control value and 0% weight already correct`);
  }

  console.log("\nDone. The flag now serves:");
  console.log(`  control  → ${controlJson}`);
  console.log(`  candidate (0%) → ${candidateJson}`);
  console.log(
    "\nNext steps:\n" +
      "  1. pnpm --filter support-bot-example simulate   (traffic flows, all on control)\n" +
      "  2. In the Reins console, start a rollout of 'candidate' to 5%\n" +
      "  3. Watch quality drop and the guard roll it back automatically",
  );
}

/** Run only when executed directly (`pnpm setup-flags`), never when imported by tests. */
function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return pathToFileURL(entry).href === import.meta.url;
  } catch {
    return false;
  }
}

if (isMainModule()) {
  main().catch((err: unknown) => {
    console.error(`setup-flags failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
