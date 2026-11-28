/**
 * Throwaway drift-check feature `ai_drift_demo` in Development ONLY (deleted by the live
 * check after use). Control value per SPEC §3 + one candidate option at weight 0.
 *
 *   npx tsx scripts/setup-drift-demo.ts
 */
import { FlagsmithAdmin } from "../src/flagsmith-admin.js";
import { loadRepoEnv, need } from "./env.js";

const CONTROL_VALUE = JSON.stringify({
  reins: 1,
  variant: "control",
  model: "demo/drift-control",
  prompt: "drift_demo@1",
  params: { temperature: 0 },
});
const CANDIDATE_VALUE = JSON.stringify({
  reins: 1,
  variant: "candidate",
  model: "demo/drift-candidate",
  prompt: "drift_demo@2",
  params: { temperature: 0 },
});

async function main(): Promise<void> {
  const env = await loadRepoEnv();
  const admin = new FlagsmithAdmin({
    apiUrl: need(env, "FLAGSMITH_API_URL"),
    apiKey: need(env, "FLAGSMITH_ADMIN_API_KEY"),
    projectId: Number(need(env, "FLAGSMITH_PROJECT_ID")),
  });
  let feature = await admin.getFeatureByName("ai_drift_demo");
  if (!feature) {
    const res = await fetch(
      `${need(env, "FLAGSMITH_API_URL").replace(/\/+$/, "")}/projects/${need(env, "FLAGSMITH_PROJECT_ID")}/features/`,
      {
        method: "POST",
        headers: {
          Authorization: `Api-Key ${need(env, "FLAGSMITH_ADMIN_API_KEY")}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name: "ai_drift_demo",
          initial_value: CONTROL_VALUE,
          default_enabled: true,
          description: "Throwaway drift-check feature (deleted after the live check)",
        }),
      },
    );
    if (!res.ok) throw new Error(`create failed: ${res.status} ${await res.text()}`);
    feature = await admin.getFeatureByName("ai_drift_demo");
    console.log(`created ai_drift_demo (id ${feature!.id})`);
  } else {
    console.log(`ai_drift_demo exists (id ${feature.id})`);
  }
  if (!feature!.multivariate_options.some((o) => o.key === "candidate")) {
    const opt = await admin.createMvOption(feature!.id, {
      stringValue: CANDIDATE_VALUE,
      key: "candidate",
      percentageAllocation: 0,
    });
    console.log(`created candidate option (id ${opt.id})`);
  }
  console.log(`featureId: ${feature!.id}`);
}

main().catch((e) => {
  console.error(String(e));
  process.exit(1);
});
