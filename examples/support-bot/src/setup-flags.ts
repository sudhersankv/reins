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
import { candidateValue, conciseValue, controlValue } from "./variants.js";

const FEATURE_NAME = "ai_support_bot";
const TAG_LABEL = "ai-config";
const SAFE_ENVIRONMENT = "Development";

const controlJson = JSON.stringify(controlValue());

/** Options the setup guarantees exist (weight 0). `candidate` is never reset — only created/updated. */
const DESIRED_OPTIONS: Array<{ key: string; json: string }> = [
  { key: "candidate", json: JSON.stringify(candidateValue()) },
  { key: "concise", json: JSON.stringify(conciseValue()) },
];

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

export interface DesiredOption {
  key: string;
  json: string;
}

export interface ExistingOption {
  id: number;
  key?: string | null;
  string_value?: string | null;
}

export interface PlanInput {
  /** Name of the environment the api key resolves to (fetched from the API). */
  envName: string;
  /** Explicit `--env <name>` consent, when given. */
  allowedEnvName?: string | undefined;
  featureExists: boolean;
  initialValue?: string | null | undefined;
  desiredOptions: DesiredOption[];
  /** Options currently on the feature (matched to desired ones by `key`). */
  existingOptions: ExistingOption[];
  /** Development feature state, when the feature exists in this environment. */
  featureState?:
    | {
        feature_state_value?: unknown;
        /** optionId → current percentage allocation. */
        weights: Array<{ optionId: number; allocation: number }>;
      }
    | undefined;
}

export interface OptionPlan {
  key: string;
  action: "create" | "update" | "none";
  /** Existing option id when action is "update". */
  optionId?: number;
  /** Create a 0%-weight mv value row in the environment state (row missing). */
  pinWeight: boolean;
  /** Human note when a non-zero weight is deliberately left alone. */
  weightNote?: string;
}

export interface SetupPlan {
  /** When set: print it and exit 1 without changing anything. */
  refuse?: string;
  createFeature: boolean;
  /** The project-level initial_value is stale (create-time-only field; note only). */
  staleInitialValueNote: boolean;
  optionPlans: OptionPlan[];
  repairControlValue: boolean;
  /** Human note about the feature state (e.g. none found). */
  stateNote?: string;
}

export function planSetup(input: PlanInput): SetupPlan {
  const plan: SetupPlan = {
    createFeature: !input.featureExists,
    staleInitialValueNote: false,
    optionPlans: [],
    repairControlValue: false,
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
    // Creation sets the control value; options are created afterwards at weight 0 and
    // environment default states are auto-created from these defaults.
    plan.optionPlans = input.desiredOptions.map((o) => ({
      key: o.key,
      action: "create",
      pinWeight: false,
    }));
    return plan;
  }

  plan.staleInitialValueNote = input.initialValue !== controlJson;

  for (const desired of input.desiredOptions) {
    const existing = input.existingOptions.find((o) => o.key === desired.key);
    if (!existing) {
      plan.optionPlans.push({ key: desired.key, action: "create", pinWeight: true });
      continue;
    }
    const optionPlan: OptionPlan = { key: desired.key, action: "none", pinWeight: false };
    if (existing.string_value !== desired.json) {
      optionPlan.action = "update";
      optionPlan.optionId = existing.id;
    }
    if (input.featureState) {
      const weight = input.featureState.weights.find((w) => w.optionId === existing.id)
        ?.allocation;
      if (weight === undefined) {
        optionPlan.pinWeight = true; // no row yet: create it at 0
      } else if (weight !== 0) {
        optionPlan.weightNote =
          `${desired.key} weight is ${weight}% (a rollout may be in progress) — leaving weights alone`;
      }
    }
    plan.optionPlans.push(optionPlan);
  }

  if (!input.featureState) {
    plan.stateNote = "no feature state found in this environment — skipping value/weight checks";
    return plan;
  }

  plan.repairControlValue = input.featureState.feature_state_value !== controlJson;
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
  let existingOptions: MvOption[] = [];
  let featureState: PlanInput["featureState"];
  let featureStateId: number | undefined;
  let featureStateRows: FeatureStateValue[] = [];

  if (feature) {
    existingOptions = await apiList<MvOption>(`projects/${projectId}/features/${feature.id}/mv-options/`);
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
      featureState = {
        feature_state_value: detail.feature_state_value,
        weights: featureStateRows.map((row) => ({
          optionId: row.multivariate_feature_option,
          allocation: row.percentage_allocation,
        })),
      };
    }
  }

  const plan = planSetup({
    envName,
    allowedEnvName,
    featureExists: feature !== undefined,
    initialValue: feature?.initial_value,
    desiredOptions: DESIRED_OPTIONS,
    existingOptions,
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
        "the control value is the grounded default, the variant options start at weight 0.",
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

  // Options: create/update per plan, preserving existing default weights.
  const resolvedOptionIds = new Map<string, number>();
  for (const optionPlan of plan.optionPlans) {
    const desired = DESIRED_OPTIONS.find((o) => o.key === optionPlan.key) as {
      key: string;
      json: string;
    };
    if (optionPlan.action === "create") {
      const created = await api<MvOption>(
        "POST",
        `projects/${projectId}/features/${featureId}/mv-options/`,
        {
          feature: featureId,
          type: "unicode",
          string_value: desired.json,
          default_percentage_allocation: 0,
          key: desired.key,
        },
      );
      resolvedOptionIds.set(desired.key, created.id);
      console.log(`created ${desired.key} option (id ${created.id}, key "${desired.key}", weight 0)`);
    } else {
      const optionId =
        optionPlan.optionId ?? existingOptions.find((o) => o.key === desired.key)?.id;
      if (optionId === undefined) continue;
      resolvedOptionIds.set(desired.key, optionId);
      if (optionPlan.action === "update") {
        const current = existingOptions.find((o) => o.id === optionId);
        // PATCH 500s on this endpoint (gotcha #2) — PUT the full body instead.
        await api("PUT", `projects/${projectId}/features/${featureId}/mv-options/${optionId}/`, {
          type: "unicode",
          feature: featureId,
          string_value: desired.json,
          default_percentage_allocation: current?.default_percentage_allocation ?? 0,
          key: desired.key,
        });
        console.log(`${desired.key} option (id ${optionId}) value refreshed`);
      } else {
        console.log(`${desired.key} option already present (id ${optionId}) — unchanged`);
      }
    }
    if (optionPlan.weightNote) {
      console.log(`note: ${optionPlan.weightNote}`);
    }
  }

  if (plan.stateNote) {
    console.log(`note: ${plan.stateNote}`);
  }

  // Environment state: repair the control value and add missing 0%-weight rows.
  // Re-read rows because option creation may have auto-created them since we planned.
  const pinKeys = plan.optionPlans.filter((o) => o.pinWeight).map((o) => o.key);
  if ((plan.repairControlValue || pinKeys.length > 0) && featureStateId !== undefined) {
    const fresh = await api<{ multivariate_feature_state_values?: FeatureStateValue[] }>(
      "GET",
      `environments/${environmentKey}/featurestates/${featureStateId}/`,
    );
    const freshRows = fresh.multivariate_feature_state_values ?? [];
    const rowsToAdd = pinKeys
      .map((key) => resolvedOptionIds.get(key) as number)
      .filter((optionId) => !freshRows.some((r) => r.multivariate_feature_option === optionId));
    if (plan.repairControlValue || rowsToAdd.length > 0) {
      await api("PUT", `environments/${environmentKey}/featurestates/${featureStateId}/`, {
        feature: featureId,
        // `enabled` intentionally omitted: never flip an existing feature's enabled state.
        ...(plan.repairControlValue ? { feature_state_value: controlJson } : {}),
        ...(rowsToAdd.length > 0
          ? {
              multivariate_feature_state_values: [
                // Existing rows keep their ids and allocations (omitting a row would delete it;
                // including a row without its id tries to create a duplicate — gotcha #5).
                ...freshRows.map((row) => ({
                  id: row.id,
                  multivariate_feature_option: row.multivariate_feature_option,
                  percentage_allocation: row.percentage_allocation,
                })),
                ...rowsToAdd.map((optionId) => ({
                  multivariate_feature_option: optionId,
                  percentage_allocation: 0,
                })),
              ],
            }
          : {}),
      });
      console.log(
        `environment feature state ${featureStateId}: ${[
          plan.repairControlValue ? "control value refreshed" : "",
          rowsToAdd.length > 0 ? `0% weight rows added for ${rowsToAdd.length} option(s)` : "",
        ]
          .filter(Boolean)
          .join(", ")}`,
      );
    } else {
      console.log(`environment feature state ${featureStateId}: control value and 0% weights already correct`);
    }
  } else if (featureStateId !== undefined && !plan.stateNote) {
    console.log(`environment feature state ${featureStateId}: control value and 0% weights already correct`);
  }

  console.log("\nDone. The flag now serves:");
  console.log(`  control  → ${controlJson}`);
  for (const desired of DESIRED_OPTIONS) {
    console.log(`  ${desired.key} (0%) → ${desired.json}`);
  }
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
