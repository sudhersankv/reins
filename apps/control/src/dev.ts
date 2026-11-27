/**
 * Dev launcher: maps the repo-root .env.local (names documented in docs/infra.md) into the
 * env vars src/config.ts expects, then starts the service. Never prints secret values.
 *
 *   pnpm dev                       # uses REINS_DATABASE_URL directly (works only where the
 *                                  #   direct MPG endpoint resolves — inside Fly)
 *   pnpm dev -- --proxy 16380      # rewrites DATABASE_URL to a local `fly mpg proxy` tunnel:
 *                                  #   fly mpg proxy 1zvn90kwv8x0kpew -p 16380
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

function parseEnvFile(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) {
      continue;
    }
    const eq = trimmed.indexOf("=");
    if (eq <= 0) {
      continue;
    }
    out.set(trimmed.slice(0, eq).trim(), trimmed.slice(eq + 1).trim());
  }
  return out;
}

async function main(): Promise<void> {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const envFile = parseEnvFile(await readFile(path.join(root, ".env.local"), "utf8"));
  const get = (name: string): string | undefined => process.env[name] ?? envFile.get(name);

  const proxyPort = process.argv.includes("--proxy")
    ? process.argv[process.argv.indexOf("--proxy") + 1]
    : undefined;

  let databaseUrl = get("DATABASE_URL") ?? get("REINS_DATABASE_URL") ?? "";
  if (proxyPort) {
    const url = new URL(databaseUrl);
    url.hostname = "127.0.0.1";
    url.port = proxyPort;
    // `fly mpg proxy` terminates TLS itself — connect to the tunnel without SSL.
    url.searchParams.set("sslmode", "disable");
    databaseUrl = url.toString();
  }

  const devKey = get("FLAGSMITH_ENV_DEV_CLIENT_KEY") ?? "";
  const prodKey = get("FLAGSMITH_ENV_PROD_CLIENT_KEY") ?? "";

  const mapped: Record<string, string> = {
    DATABASE_URL: databaseUrl,
    FLAGSMITH_API_URL: get("FLAGSMITH_API_URL") ?? "",
    FLAGSMITH_ADMIN_API_KEY: get("FLAGSMITH_ADMIN_API_KEY") ?? "",
    FLAGSMITH_PROJECT_ID: get("FLAGSMITH_PROJECT_ID") ?? "",
    REINS_ENVIRONMENTS: `Development=${devKey},Production=${prodKey}`,
    REINS_ADMIN_TOKEN: get("REINS_ADMIN_TOKEN") ?? "",
    REINS_COLLECTOR_KEY: get("REINS_COLLECTOR_KEY") ?? "",
    REINS_GUARD_INTERVAL_MS: get("REINS_GUARD_INTERVAL_MS") ?? "30000",
    PORT: get("PORT") ?? "8080",
  };
  const webhook = get("REINS_ALERT_WEBHOOK_URL");
  if (webhook) {
    mapped["REINS_ALERT_WEBHOOK_URL"] = webhook;
  }

  const missing = Object.entries(mapped)
    .filter(([, v]) => v === "")
    .map(([k]) => k);
  if (missing.length > 0) {
    console.error(
      `Missing configuration (set in .env.local or the environment): ${missing.join(", ")}`,
    );
    process.exit(1);
  }

  for (const [k, v] of Object.entries(mapped)) {
    process.env[k] = v;
  }
  console.log("reins-control dev: configuration loaded from .env.local (values hidden)");
  await import("./index.js");
}

main().catch((e) => {
  console.error(String(e));
  process.exit(1);
});
