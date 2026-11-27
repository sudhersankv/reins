/**
 * Production entrypoint: load config, run migrations, start the guard loop (advisory-locked)
 * and serve the API. Fly runs exactly one machine; the Postgres advisory lock is the belt to
 * that brace — a second instance would serve the API but never run the loop.
 */
import { serve } from "@hono/node-server";
import { loadConfig } from "./config.js";
import { FlagsmithAdmin } from "./flagsmith-admin.js";
import { GuardLoop } from "./guard-loop.js";
import { buildApp } from "./server.js";
import { PostgresStore } from "./store.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const store = new PostgresStore(config.databaseUrl);
  await store.migrate();

  const admin = new FlagsmithAdmin({
    apiUrl: config.flagsmithApiUrl,
    apiKey: config.flagsmithAdminApiKey,
    projectId: config.flagsmithProjectId,
  });

  // Feature Health webhook URL is found-or-created lazily and cached.
  let healthWebhook: string | null = null;
  const getHealthWebhookUrl = async (): Promise<string> => {
    if (healthWebhook === null) {
      healthWebhook = (await admin.findOrCreateHealthProvider()).webhook_url;
    }
    return healthWebhook;
  };

  const guardLoop = new GuardLoop({
    store,
    admin,
    config,
    logger: console,
    getHealthWebhookUrl,
  });
  const running = await guardLoop.start();
  console.log(
    running
      ? `guard loop running every ${config.guardIntervalMs}ms (advisory lock held)`
      : "guard loop NOT running on this instance (lock held elsewhere)",
  );

  const app = buildApp({ store, admin, config, guardLoop, logger: console });
  serve({ fetch: app.fetch, port: config.port }, (info) => {
    console.log(`reins-control listening on :${info.port}`);
  });

  const shutdown = async (): Promise<void> => {
    await guardLoop.stop();
    await store.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

main().catch((e) => {
  console.error(`reins-control failed to start: ${String(e)}`);
  process.exit(1);
});
