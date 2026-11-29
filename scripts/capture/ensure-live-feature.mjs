/**
 * Idempotently create/verify the `ai_live_demo` multivariate feature (WS12b run 1),
 * following the ensure-hero-feature.mjs pattern — same shape, but with the REAL model
 * ids used by the live-LLM hero run:
 *
 *   control   = claude-sonnet-5-5 + support_bot@1 (grounded, thorough)
 *   candidate = claude-haiku-4-5  + support_bot@2 (lean, answers from memory)
 *               (gemini-3-1-flash-lite was rejected: reasoning-only, empty completions)
 *
 * Safety: Development only; never flips `enabled`; weight reset only when resetWeight
 * is allowed. Never prints secrets.
 */
import path from "node:path";
import { flagsmithAdmin, loadEnv, requireEnv } from "./lib/shared.mjs";

export const LIVE_FEATURE = "ai_live_demo";
const TAG_LABEL = "ai-config";

export const LIVE_CONTROL = {
  reins: 1,
  variant: "control",
  model: "claude-sonnet-5-5",
  prompt: "support_bot@1",
  // No `temperature`: the gateway's claude-sonnet-5-5 rejects that parameter (HTTP 400).
  params: { max_tokens: 500 },
};
export const LIVE_CANDIDATE = {
  reins: 1,
  variant: "candidate",
  model: "claude-haiku-4-5",
  prompt: "support_bot@2",
  // (gemini-3-1-flash-lite rejected: reasoning-only, empty completions at this budget.)
  params: { max_tokens: 120 },
};

const controlJson = JSON.stringify(LIVE_CONTROL);
const candidateJson = JSON.stringify(LIVE_CANDIDATE);

export async function ensureLiveFeature(env, { resetWeight = false, log = console.log } = {}) {
  requireEnv(env, ["FLAGSMITH_ADMIN_API_KEY", "FLAGSMITH_PROJECT_ID", "FLAGSMITH_ENV_DEV_CLIENT_KEY"]);
  const { api, apiList } = flagsmithAdmin(env);
  const projectId = env.FLAGSMITH_PROJECT_ID;
  const environmentKey = env.FLAGSMITH_ENV_DEV_CLIENT_KEY;

  const envInfo = await api("GET", `environments/${environmentKey}/`);
  if (envInfo.name !== "Development") {
    throw new Error(`refusing: key resolves to "${envInfo.name}", not "Development"`);
  }

  const features = await apiList(`projects/${projectId}/features/?search=${LIVE_FEATURE}`);
  let feature = features.find((f) => f.name === LIVE_FEATURE);

  if (!feature) {
    let tagId = null;
    try {
      const tags = await apiList(`projects/${projectId}/tags/?search=${TAG_LABEL}`);
      tagId = tags.find((t) => t.label === TAG_LABEL)?.id ?? null;
    } catch {
      tagId = null;
    }
    feature = await api("POST", `projects/${projectId}/features/`, {
      name: LIVE_FEATURE,
      type: "MULTIVARIATE",
      default_enabled: true,
      initial_value: controlJson,
      description:
        "Reins AI config for the LIVE-LLM hero demo (WS12b). Real models: control " +
        "claude-sonnet-5-5 (grounded) vs candidate claude-haiku-4-5 (from memory).",
      ...(tagId !== null ? { tags: [tagId] } : {}),
    });
    log(`created feature ${LIVE_FEATURE} (id ${feature.id})`);
  } else {
    log(`feature ${LIVE_FEATURE} exists (id ${feature.id}) — reusing`);
  }
  const featureId = feature.id;

  const options = await apiList(`projects/${projectId}/features/${featureId}/mv-options/`);
  let option = options.find((o) => o.key === "candidate");
  if (!option) {
    option = await api("POST", `projects/${projectId}/features/${featureId}/mv-options/`, {
      feature: featureId,
      type: "unicode",
      string_value: candidateJson,
      default_percentage_allocation: 0,
      key: "candidate",
    });
    log(`created candidate option (id ${option.id}, weight 0)`);
  } else if (option.string_value !== candidateJson) {
    // PATCH 500s on this endpoint (infra gotcha #2) — PUT the full body.
    await api("PUT", `projects/${projectId}/features/${featureId}/mv-options/${option.id}/`, {
      type: "unicode",
      feature: featureId,
      string_value: candidateJson,
      default_percentage_allocation: option.default_percentage_allocation ?? 0,
      key: "candidate",
    });
    log(`candidate option (id ${option.id}) value refreshed`);
  } else {
    log(`candidate option present (id ${option.id}) — unchanged`);
  }

  const states = await apiList(
    `environments/${environmentKey}/featurestates/?feature_name=${LIVE_FEATURE}`,
  );
  const state = states[0];
  if (!state) {
    log("note: no environment feature state yet — skipping value/weight checks");
    return { featureId, optionId: option.id };
  }
  const detail = await api("GET", `environments/${environmentKey}/featurestates/${state.id}/`);
  const rows = detail.multivariate_feature_state_values ?? [];
  const candidateRow = rows.find((r) => r.multivariate_feature_option === option.id);
  const repairControl = detail.feature_state_value !== controlJson;
  const needsWeightReset = candidateRow === undefined || candidateRow.percentage_allocation !== 0;

  if (!repairControl && !needsWeightReset) {
    log(`feature state ${state.id}: control value and 0% candidate weight already correct`);
    return { featureId, optionId: option.id };
  }
  if (needsWeightReset && !resetWeight && candidateRow && candidateRow.percentage_allocation !== 0) {
    log(
      `note: candidate weight is ${candidateRow.percentage_allocation}% — left alone ` +
        `(resetWeight not allowed; a rollout may be in progress)`,
    );
    if (!repairControl) return { featureId, optionId: option.id };
  }

  await api("PUT", `environments/${environmentKey}/featurestates/${state.id}/`, {
    feature: featureId,
    ...(repairControl ? { feature_state_value: controlJson } : {}),
    ...(needsWeightReset && (resetWeight || candidateRow === undefined)
      ? {
          multivariate_feature_state_values: [
            ...rows
              .filter((r) => r.multivariate_feature_option !== option.id)
              .map((r) => ({
                id: r.id,
                multivariate_feature_option: r.multivariate_feature_option,
                percentage_allocation: r.percentage_allocation,
              })),
            { multivariate_feature_option: option.id, percentage_allocation: 0 },
          ],
        }
      : {}),
  });
  log(
    `feature state ${state.id}: ${[
      repairControl ? "control value refreshed" : "",
      needsWeightReset ? "candidate weight pinned to 0%" : "",
    ]
      .filter(Boolean)
      .join(", ")}`,
  );
  return { featureId, optionId: option.id };
}

// CLI entry: node ensure-live-feature.mjs  (no weight reset — safe default)
if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const env = loadEnv();
  ensureLiveFeature(env)
    .then(() => console.log("done"))
    .catch((err) => {
      console.error(`ensure-live-feature failed: ${err.message}`);
      process.exit(1);
    });
}
