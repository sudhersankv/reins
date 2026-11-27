/**
 * Boot-time configuration, validated with zod. Values come from process env in production
 * (Fly secrets); the dev launcher (src/dev.ts) maps the repo-root .env.local into these
 * names. Nothing here ever logs secret values.
 */
import { z } from "zod";

export interface ReinsEnvironment {
  /** Flagsmith environment name, e.g. "Development". Used in Feature Health events. */
  name: string;
  /** Environment API key (client key) used in Admin API paths. */
  key: string;
}

const configSchema = z.object({
  DATABASE_URL: z.string().min(1),
  FLAGSMITH_API_URL: z.url(),
  FLAGSMITH_ADMIN_API_KEY: z.string().min(1),
  FLAGSMITH_PROJECT_ID: z.coerce.number().int().positive(),
  /** e.g. "Development=<env api key>,Production=<env api key>" */
  REINS_ENVIRONMENTS: z.string().min(1),
  REINS_ADMIN_TOKEN: z.string().min(8),
  /** Optional read-only token for judges: GET /api only, mutations → 403 read_only. */
  REINS_VIEWER_TOKEN: z.string().min(8).optional(),
  REINS_COLLECTOR_KEY: z.string().min(8),
  REINS_GUARD_INTERVAL_MS: z.coerce.number().int().positive().default(30_000),
  REINS_ALERT_WEBHOOK_URL: z.url().optional(),
  PORT: z.coerce.number().int().positive().default(8080),
});

export interface ControlConfig {
  databaseUrl: string;
  flagsmithApiUrl: string;
  flagsmithAdminApiKey: string;
  flagsmithProjectId: number;
  environments: ReinsEnvironment[];
  adminToken: string;
  /** Optional read-only token (judges): all GET /api; mutations → 403 read_only. */
  viewerToken: string | null;
  collectorKey: string;
  guardIntervalMs: number;
  alertWebhookUrl: string | null;
  port: number;
}

export function parseEnvironments(raw: string): ReinsEnvironment[] {
  const envs: ReinsEnvironment[] = [];
  for (const pair of raw.split(",")) {
    const trimmed = pair.trim();
    if (trimmed === "") {
      continue;
    }
    const eq = trimmed.indexOf("=");
    if (eq <= 0 || eq === trimmed.length - 1) {
      throw new Error(
        `REINS_ENVIRONMENTS entry "${trimmed}" must look like Name=<environment api key>`,
      );
    }
    envs.push({ name: trimmed.slice(0, eq).trim(), key: trimmed.slice(eq + 1).trim() });
  }
  if (envs.length === 0) {
    throw new Error("REINS_ENVIRONMENTS must name at least one environment");
  }
  return envs;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ControlConfig {
  const parsed = configSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`reins-control configuration invalid: ${issues}`);
  }
  const e = parsed.data;
  return {
    databaseUrl: e.DATABASE_URL,
    flagsmithApiUrl: e.FLAGSMITH_API_URL,
    flagsmithAdminApiKey: e.FLAGSMITH_ADMIN_API_KEY,
    flagsmithProjectId: e.FLAGSMITH_PROJECT_ID,
    environments: parseEnvironments(e.REINS_ENVIRONMENTS),
    adminToken: e.REINS_ADMIN_TOKEN,
    viewerToken: e.REINS_VIEWER_TOKEN ?? null,
    collectorKey: e.REINS_COLLECTOR_KEY,
    guardIntervalMs: e.REINS_GUARD_INTERVAL_MS,
    alertWebhookUrl: e.REINS_ALERT_WEBHOOK_URL ?? null,
    port: e.PORT,
  };
}

export function envByName(config: ControlConfig, name: string): ReinsEnvironment | undefined {
  return config.environments.find((e) => e.name.toLowerCase() === name.toLowerCase());
}
