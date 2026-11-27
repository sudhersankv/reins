/**
 * Idempotently create/verify the `ai_hero_demo` multivariate feature in the Development
 * environment — same approach as examples/support-bot/src/setup-flags.ts, dedicated to the
 * hero capture so repeated runs never touch the support-bot demo feature.
 *
 *   control   = support-bot control config (grounded default, prompt support_bot@1)
 *   candidate = lean config (prompt support_bot@2), option key "candidate", weight 0
 *
 * Safety: Development only (refuses otherwise); never flips `enabled`; resets a non-zero
 * candidate weight to 0 only when resetWeight is allowed (hero.mjs allows it only after
 * confirming no rollout is active on the control service). Never prints secrets.
 */
import path from "node:path";
import { flagsmithAdmin, loadEnv, requireEnv } from "./lib/shared.mjs";

export const HERO_FEATURE = "ai_hero_demo";
const TAG_LABEL = "ai-config";

export const HERO_CONTROL = {
  reins: 1,
  variant: "control",
  model: "acme/cloud-large",
  prompt: "support_bot@1",
  params: { temperature: 0.2, max_tokens: 500 },
};
export const HERO_CANDIDATE = {
  reins: 1,
  variant: "candidate",
  model: "acme/cloud-small",
  prompt: "support_bot@2",
  params: { temperature: 0.5, max_tokens: 120 },
};

const controlJson = JSON.stringify(HERO_CONTROL);
const candidateJson = JSON.stringify(HERO_CANDIDATE);

export async function ensureHeroFeature(env, { resetWeight = false, log = console.log } = {}) {
  requireEnv(env, ["FLAGSMITH_ADMIN_API_KEY", "FLAGSMITH_PROJECT_ID", "FLAGSMITH_ENV_DEV_CLIENT_KEY"]);
  const { api, apiList } = flagsmithAdmin(env);
  const projectId = env.FLAGSMITH_PROJECT_ID;
  const environmentKey = env.FLAGSMITH_ENV_DEV_CLIENT_KEY;

  // Environment guard: Development only.
  const envInfo = await api("GET", `environments/${environmentKey}/`);
  if (envInfo.name !== "Development") {
    throw new Error(`refusing: key resolves to "${envInfo.name}", not "Development"`);
  }

  const features = await apiList(`projects/${projectId}/features/?search=${HERO_FEATURE}`);
  let feature = features.find((f) => f.name === HERO_FEATURE);

  if (!feature) {
    let tagId = null;
    try {
      const tags = await apiList(`projects/${projectId}/tags/?search=${TAG_LABEL}`);
      tagId = tags.find((t) => t.label === TAG_LABEL)?.id ?? null;
    } catch {
      tagId = null; // tags are best-effort
    }
    feature = await api("POST", `projects/${projectId}/features/`, {
      name: HERO_FEATURE,
      type: "MULTIVARIATE",
      default_enabled: true,
      initial_value: controlJson,
      description:
        "Reins AI config for the hero demo capture (WS13). AIConfigValue v1 JSON (SPEC §3); " +
        "candidate starts at weight 0 and is rolled out by the capture script.",
      ...(tagId !== null ? { tags: [tagId] } : {}),
    });
    log(`created feature ${HERO_FEATURE} (id ${feature.id})`);
  } else {
    log(`feature ${HERO_FEATURE} exists (id ${feature.id}) — reusing`);
  }
  const featureId = feature.id;

  // Candidate option, key "candidate".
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

  // Environment feature state: repair control value; pin candidate weight when allowed.
  const states = await apiList(
    `environments/${environmentKey}/featurestates/?feature_name=${HERO_FEATURE}`,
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
    // `enabled` intentionally omitted: never flip an existing feature's enabled state.
    ...(repairControl ? { feature_state_value: controlJson } : {}),
    ...(needsWeightReset && (resetWeight || candidateRow === undefined)
      ? {
          multivariate_feature_state_values: [
            // Existing rows keep their ids (omitting a row deletes it — gotcha #5).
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

// CLI entry: node ensure-hero-feature.mjs  (no weight reset — safe default)
if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const env = loadEnv();
  ensureHeroFeature(env)
    .then(() => console.log("done"))
    .catch((err) => {
      console.error(`ensure-hero-feature failed: ${err.message}`);
      process.exit(1);
    });
}
