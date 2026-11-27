/**
 * M2 live-data fix: the reviewer saw `ai_support_bot` serving a control value mislabelled
 * "baseline". SPEC §3 requires "control". Checks BOTH environments and rewrites the env-default
 * featurestate value JSON with "variant":"control" where needed — weights and every other
 * field untouched (docs/infra.md Q5; gotcha #5: every mv-value id included).
 *
 *   npx tsx scripts/fix-control-variant.ts [featureName]
 */
import { FlagsmithAdmin } from "../src/flagsmith-admin.js";
import { loadRepoEnv, need } from "./env.js";

async function main(): Promise<void> {
  const featureName = process.argv[2] ?? "ai_support_bot";
  const env = await loadRepoEnv();
  const admin = new FlagsmithAdmin({
    apiUrl: need(env, "FLAGSMITH_API_URL"),
    apiKey: need(env, "FLAGSMITH_ADMIN_API_KEY"),
    projectId: Number(need(env, "FLAGSMITH_PROJECT_ID")),
  });

  const feature = await admin.getFeatureByName(featureName);
  if (!feature) {
    throw new Error(`feature "${featureName}" not found`);
  }
  console.log(`feature ${featureName} (id ${feature.id}); project initial_value variant: ${
    (() => { try { return String(JSON.parse(feature.initial_value ?? "{}")["variant"]); } catch { return "(unparseable)"; } })()
  }`);

  const envs: [string, string][] = [
    ["Development", need(env, "FLAGSMITH_ENV_DEV_CLIENT_KEY")],
    ["Production", need(env, "FLAGSMITH_ENV_PROD_CLIENT_KEY")],
  ];
  for (const [envName, envKey] of envs) {
    const row = await admin.getEnvFeatureState(envKey, feature.id);
    const raw = row.feature_state_value ?? "";
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      console.log(`[${envName}] control value is not JSON — skipped`);
      continue;
    }
    const before = String(parsed["variant"]);
    if (before === "control") {
      console.log(`[${envName}] already "variant":"control" — no change`);
      continue;
    }
    parsed["variant"] = "control";
    const after = JSON.stringify(parsed);
    // putFeatureState keeps enabled + environment + every mv-value id; weights untouched.
    await admin.putFeatureState(envKey, row, { controlValue: after });
    console.log(`[${envName}] BEFORE: ${raw}`);
    console.log(`[${envName}] AFTER:  ${after}`);
  }
}

main().catch((e) => {
  console.error(String(e));
  process.exit(1);
});
