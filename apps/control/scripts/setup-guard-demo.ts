/**
 * Create the WS5 e2e demo feature `ai_guard_demo` in the Development environment ONLY:
 * control value per SPEC §3 ("variant":"control"), one multivariate option "candidate" at
 * weight 0 (key set via the mv-options endpoint — infra.md gotchas #2–3). Idempotent.
 *
 *   npx tsx scripts/setup-guard-demo.ts
 */
import { FlagsmithAdmin } from "../src/flagsmith-admin.js";
import { loadRepoEnv, need } from "./env.js";

const CONTROL_VALUE = JSON.stringify({
  reins: 1,
  variant: "control",
  model: "demo/control-good",
  prompt: "guard_demo@1",
  params: { temperature: 0 },
});

const CANDIDATE_VALUE = JSON.stringify({
  reins: 1,
  variant: "candidate",
  model: "demo/candidate-bad",
  prompt: "guard_demo@2",
  params: { temperature: 0 },
});

async function main(): Promise<void> {
  const env = await loadRepoEnv();
  const admin = new FlagsmithAdmin({
    apiUrl: need(env, "FLAGSMITH_API_URL"),
    apiKey: need(env, "FLAGSMITH_ADMIN_API_KEY"),
    projectId: Number(need(env, "FLAGSMITH_PROJECT_ID")),
  });

  let feature = await admin.getFeatureByName("ai_guard_demo");
  if (!feature) {
    const created = await fetch(
      `${need(env, "FLAGSMITH_API_URL").replace(/\/+$/, "")}/projects/${need(env, "FLAGSMITH_PROJECT_ID")}/features/`,
      {
        method: "POST",
        headers: {
          Authorization: `Api-Key ${need(env, "FLAGSMITH_ADMIN_API_KEY")}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name: "ai_guard_demo",
          initial_value: CONTROL_VALUE,
          default_enabled: true,
          description: "Reins WS5 guard-loop e2e demo (safe to leave rolled back)",
        }),
      },
    );
    if (!created.ok) {
      throw new Error(`feature create failed: ${created.status} ${await created.text()}`);
    }
    feature = await admin.getFeatureByName("ai_guard_demo");
    console.log(`created feature ai_guard_demo (id ${feature!.id})`);
  } else {
    console.log(`feature ai_guard_demo already exists (id ${feature.id})`);
  }

  const option = feature!.multivariate_options.find((o) => o.key === "candidate");
  if (!option) {
    const created = await admin.createMvOption(feature!.id, {
      stringValue: CANDIDATE_VALUE,
      key: "candidate",
      percentageAllocation: 0,
    });
    console.log(`created mv option candidate (id ${created.id}, weight 0)`);
  } else {
    console.log(`mv option candidate already exists (id ${option.id})`);
  }

  const devKey = need(env, "FLAGSMITH_ENV_DEV_CLIENT_KEY");
  const stateRow = await admin.getEnvFeatureState(devKey, feature!.id);
  console.log(
    JSON.stringify(
      {
        featureId: feature!.id,
        envFeatureStateId: stateRow.id,
        enabled: stateRow.enabled,
        controlValue: stateRow.feature_state_value,
        weights: stateRow.multivariate_feature_state_values,
      },
      null,
      2,
    ),
  );
}

main().catch((e) => {
  console.error(String(e));
  process.exit(1);
});
