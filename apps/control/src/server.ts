/**
 * HTTP surface (Hono): the run collector (POST /v1/runs), the console JSON API (/api/*),
 * /healthz and the static console (web/dist, built by WS6). Full contract: docs/control-api.md.
 *
 * Auth: the collector needs `Authorization: Bearer <REINS_COLLECTOR_KEY>`, the console API
 * needs `Bearer <REINS_ADMIN_TOKEN>` (or the read-only `<REINS_VIEWER_TOKEN>` for judges:
 * GETs only, mutations → 403 `read_only`), and every mutating /api call needs an
 * `X-Reins-Actor: <name>` header (D4 — human actions are recorded in the audit trail).
 * `GET /api/whoami` reports the token's role so the console renders a read-only badge.
 */
import { randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import type { Context, Next } from "hono";
import { parseAIConfigValue, type Logger } from "reins";
import type { RunRecord } from "reins/wire";
import { z } from "zod";
import { envByName, type ControlConfig } from "./config.js";
import { FlagsmithApiError, type AdminApi, type FeatureDetail } from "./flagsmith-admin.js";
import {
  DEFAULT_THRESHOLDS,
  emptyStats,
  evaluate,
  type GuardrailThresholds,
} from "./guardrails.js";
import type { GuardLoop } from "./guard-loop.js";
import { DEFAULT_STEPS, isGuarded, validateSteps, type RolloutEvent } from "./rollout-machine.js";
import type { ControlStore, RolloutRow } from "./store.js";

const MAX_BATCH_BYTES = 2 * 1024 * 1024; // 2 MiB (SPEC §5.1 / infra.md gotcha #9)
const MAX_BATCH_RUNS = 5_000;

// ---------------------------------------------------------------------------
// validation

const runRecordSchema = z.object({
  id: z.uuid(), // M5: must be a UUID; invalid records are rejected, never 500 the batch
  config_key: z.string().min(1).max(200),
  feature: z.string().min(1).max(200),
  variant: z.string().min(1).max(200),
  environment: z.string().min(1).max(200),
  identity_hash: z.string().min(1).max(200),
  session_id: z.string().max(200).nullable(),
  latency_ms: z.number().nonnegative(),
  input_tokens: z.number().int().nonnegative().nullable(),
  output_tokens: z.number().int().nonnegative().nullable(),
  cost_usd: z.number().nonnegative().nullable(),
  error: z.boolean(),
  score: z.number().min(0).max(1).nullable(),
  ts: z.iso.datetime(),
});

const createRolloutSchema = z.object({
  env: z.string().min(1),
  candidateKey: z.string().min(1),
  steps: z.array(z.number().int()).optional(),
  thresholds: z
    .object({
      qualityDrop: z.number().positive().optional(),
      errorRateIncrease: z.number().positive().optional(),
      latencyMultiplier: z.number().min(1).optional(),
      costMultiplier: z.number().min(1).optional(),
      minRuns: z.number().int().positive().optional(),
      minScoredRuns: z.number().int().positive().optional(),
    })
    .optional(),
  windowMinutes: z.number().int().positive().max(24 * 60).optional(),
});

const createExperimentSchema = z.object({
  env: z.string().min(1),
  candidateKey: z.string().min(1),
  /** Percentage of in-experiment traffic sent to the candidate (control gets the rest). */
  split: z.number().int().min(1).max(99),
  windowMinutes: z.number().int().positive().max(24 * 60).optional(),
});

// ---------------------------------------------------------------------------
// helpers

class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

function tokenEqual(provided: string | undefined, expected: string): boolean {
  if (!provided) {
    return false;
  }
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function bearerToken(c: Context): string | undefined {
  const header = c.req.header("Authorization");
  if (!header?.startsWith("Bearer ")) {
    return undefined;
  }
  return header.slice("Bearer ".length).trim();
}

/**
 * M3: enforce the batch size limit WHILE streaming — reject as soon as the byte counter
 * exceeds the limit instead of after buffering the whole body.
 */
export async function readBodyWithLimit(
  body: ReadableStream<Uint8Array> | null,
  limit: number,
): Promise<{ ok: true; text: string } | { ok: false; bytes: number }> {
  if (!body) {
    return { ok: true, text: "" };
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => {});
      return { ok: false, bytes: total };
    }
    chunks.push(value);
  }
  return { ok: true, text: Buffer.concat(chunks).toString("utf8") };
}

export interface ServerDeps {
  store: ControlStore;
  admin: AdminApi;
  config: ControlConfig;
  guardLoop: GuardLoop;
  logger?: Logger;
}

interface VariantView {
  key: string;
  optionId: number | null;
  weight: number;
  value: ReturnType<typeof parseAIConfigValue>;
  rawValue: string | null;
}

function buildVariantViews(
  feature: FeatureDetail,
  mvWeights: Map<number, number>,
): VariantView[] {
  const views: VariantView[] = [];
  let allocated = 0;
  for (const opt of feature.multivariate_options) {
    const weight = mvWeights.get(opt.id) ?? opt.default_percentage_allocation;
    allocated += weight;
    views.push({
      key: opt.key ?? `option-${opt.id}`,
      optionId: opt.id,
      weight,
      value: parseAIConfigValue(opt.string_value),
      rawValue: opt.string_value,
    });
  }
  views.unshift({
    key: "control",
    optionId: null,
    weight: Math.max(0, 100 - allocated),
    value: parseAIConfigValue(feature.initial_value),
    rawValue: feature.initial_value,
  });
  return views;
}

function rolloutView(r: RolloutRow) {
  return {
    id: r.id,
    feature: r.feature,
    environment: r.environment,
    candidateKey: r.candidateKey,
    mode: r.mode,
    experimentId: r.experimentId,
    state: r.state,
    stepIndex: r.stepIndex,
    steps: r.steps,
    currentWeight: ["draft", "done", "rolled_back"].includes(r.state)
      ? 0
      : (r.steps[r.stepIndex] ?? 0),
    thresholds: r.thresholds,
    windowMinutes: r.windowMinutes,
    pendingAction: r.pendingAction,
    lastError: r.lastError,
    createdBy: r.createdBy,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

// ---------------------------------------------------------------------------
// app

type AppContext = { Variables: { actor: string; role: "admin" | "viewer" } };

export function buildApp(deps: ServerDeps): Hono<AppContext> {
  const { store, admin, config, guardLoop } = deps;
  const app = new Hono<AppContext>();

  app.onError((err, c) => {
    if (err instanceof z.ZodError) {
      return c.json(
        {
          error: "invalid_request",
          message: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
        },
        400,
      );
    }
    if (err instanceof HttpError) {
      return c.json({ error: "request_error", message: err.message }, err.status as 400);
    }
    if (err instanceof FlagsmithApiError) {
      return c.json(
        { error: "flagsmith_error", message: err.message, status: err.status },
        502,
      );
    }
    deps.logger?.error(`unhandled error: ${String(err)}`);
    return c.json({ error: "internal_error", message: String(err) }, 500);
  });

  app.get("/healthz", (c) => c.json({ ok: true, service: "reins-control" }));

  // ------------------------------------------------------------- collector

  app.post("/v1/runs", async (c) => {
    if (!tokenEqual(bearerToken(c), config.collectorKey)) {
      return c.json({ error: "unauthorized" }, 401);
    }
    const contentLength = Number(c.req.header("Content-Length") ?? "0");
    if (contentLength > MAX_BATCH_BYTES) {
      return c.json({ error: "batch too large", limit: MAX_BATCH_BYTES }, 413);
    }
    // M3: streaming read — rejects the moment the limit is exceeded.
    const body = await readBodyWithLimit(c.req.raw.body, MAX_BATCH_BYTES);
    if (!body.ok) {
      return c.json({ error: "batch too large", limit: MAX_BATCH_BYTES }, 413);
    }
    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(body.text);
    } catch {
      return c.json({ error: "invalid JSON" }, 400);
    }
    const runs = (parsedBody as { runs?: unknown })?.runs;
    if (!Array.isArray(runs) || runs.length === 0) {
      return c.json({ error: "body must be {runs: [...]}" }, 400);
    }
    if (runs.length > MAX_BATCH_RUNS) {
      return c.json({ error: `too many runs in one batch (max ${MAX_BATCH_RUNS})` }, 413);
    }
    const valid: RunRecord[] = [];
    const reasons: Record<string, number> = {};
    const reject = (reason: string) => {
      reasons[reason] = (reasons[reason] ?? 0) + 1;
    };
    // M4: reject runs outside [now − 24h, now + 5m].
    const minTs = Date.now() - 24 * 60 * 60_000;
    const maxTs = Date.now() + 5 * 60_000;
    for (const item of runs) {
      const parsed = runRecordSchema.safeParse(item);
      if (!parsed.success) {
        reject("invalid");
        continue;
      }
      // M6: unknown environment names (matched case-insensitively against config).
      if (!envByName(config, parsed.data.environment)) {
        reject("unknown_environment");
        continue;
      }
      const ts = Date.parse(parsed.data.ts);
      if (ts < minTs || ts > maxTs) {
        reject("ts_out_of_window");
        continue;
      }
      valid.push(parsed.data as RunRecord);
    }
    const accepted = await store.insertRuns(valid);
    const rejected = runs.length - valid.length;
    return c.json({ accepted, rejected, reasons });
  });

  // ------------------------------------------------------------- admin auth

  app.use("/api/*", async (c: Context, next: Next) => {
    const token = bearerToken(c);
    const isAdmin = tokenEqual(token, config.adminToken);
    const isViewer =
      !isAdmin && config.viewerToken !== null && tokenEqual(token, config.viewerToken);
    if (!isAdmin && !isViewer) {
      return c.json({ error: "unauthorized" }, 401);
    }
    const role = isAdmin ? "admin" : "viewer";
    c.set("role", role);
    if (c.req.method !== "GET") {
      if (role === "viewer") {
        return c.json({ error: "read_only", message: "viewer token is read-only (demo access)" }, 403);
      }
      const actor = c.req.header("X-Reins-Actor")?.trim();
      if (!actor) {
        return c.json(
          {
            error: "actor_required",
            message: "X-Reins-Actor header is required for changes (D4)",
          },
          403,
        );
      }
      c.set("actor", actor);
    }
    await next();
  });

  const actorOf = (c: Context<AppContext>): string => c.get("actor");

  app.get("/api/whoami", (c) => c.json({ role: c.get("role") as "admin" | "viewer" }));

  const resolveEnv = (name: string | undefined) => {
    const env = name ? envByName(config, name) : undefined;
    if (!env) {
      const known = config.environments.map((e) => e.name).join(", ");
      throw new HttpError(400, `unknown env "${name ?? ""}" (configured: ${known})`);
    }
    return env;
  };

  const jsonBody = async (c: Context): Promise<unknown> => {
    try {
      return await c.req.json();
    } catch {
      throw new HttpError(400, "invalid JSON body");
    }
  };

  const loadFeature = async (name: string): Promise<FeatureDetail> => {
    const feature = await admin.getFeatureByName(name);
    if (!feature) {
      throw new HttpError(404, `feature "${name}" not found in Flagsmith project`);
    }
    return feature;
  };

  // ------------------------------------------------------------- console API

  app.get("/api/environments", (c) =>
    c.json({
      environments: config.environments.map((e) => ({ name: e.name, key: e.key })),
    }),
  );

  app.get("/api/configs", async (c) => {
    const env = resolveEnv(c.req.query("env"));
    const [features, tags] = await Promise.all([admin.listAiFeatures(), admin.listTags()]);
    const unhealthyTagIds = new Set(
      tags.filter((t) => t.label.toLowerCase() === "unhealthy").map((t) => t.id),
    );
    const configs = await Promise.all(
      features.map(async (f) => {
        const [detail, stateRow, rollout] = await Promise.all([
          admin.getFeature(f.id),
          admin.getEnvFeatureState(env.key, f.id).catch(() => null),
          store.latestVisibleRollout(f.name, env.name),
        ]);
        const mvWeights = new Map(
          (stateRow?.multivariate_feature_state_values ?? []).map((v) => [
            v.multivariate_feature_option,
            v.percentage_allocation,
          ]),
        );
        return {
          id: f.id,
          name: f.name,
          enabled: stateRow?.enabled ?? f.default_enabled,
          health: f.tags.some((t) => unhealthyTagIds.has(t)) ? "unhealthy" : "healthy",
          variants: buildVariantViews(detail, mvWeights),
          // Latest non-done rollout (rolled_back stays visible until resolved) + whether
          // it is actively serving candidate traffic.
          rollout: rollout ? rolloutView(rollout) : null,
          rolloutActive: rollout !== null && isGuarded(rollout.state),
        };
      }),
    );
    return c.json({ environment: env.name, configs });
  });

  app.get("/api/configs/:feature", async (c) => {
    const env = resolveEnv(c.req.query("env"));
    const windowMinutes = Math.min(Math.max(Number(c.req.query("window") ?? "60") || 60, 1), 24 * 60);
    const feature = await loadFeature(c.req.param("feature"));
    const stateRow = await admin.getEnvFeatureState(env.key, feature.id);
    const mvWeights = new Map(
      stateRow.multivariate_feature_state_values.map((v) => [
        v.multivariate_feature_option,
        v.percentage_allocation,
      ]),
    );
    const [stats, series, rollout, audit] = await Promise.all([
      store.statsPerVariant(feature.name, env.name, windowMinutes),
      store.timeseries(feature.name, env.name, windowMinutes),
      store.latestVisibleRollout(feature.name, env.name),
      store.listAudit(feature.name, env.name, 50),
    ]);

    // Guardrail verdict against the visible rollout's candidate — computed even after a
    // rollback, so the console can show the breach verdict and its numbers on the incident.
    let evaluation = null;
    if (rollout) {
      const controlArm = await store.statsExcludingVariant(
        feature.name,
        env.name,
        windowMinutes,
        rollout.candidateKey,
      );
      const candidate = stats.get(rollout.candidateKey) ?? emptyStats();
      evaluation = {
        ...evaluate(controlArm, candidate, rollout.thresholds),
        evaluatedAt: new Date().toISOString(),
      };
    }

    // M2: warn about variant labels that are neither "control" nor the active candidate
    // (e.g. a control value mislabelled "baseline" — it still counts as control arm).
    const warnings: string[] = [];
    for (const label of stats.keys()) {
      if (label !== "control" && label !== rollout?.candidateKey) {
        warnings.push(
          `runs found with variant label "${label}" — expected "control" (SPEC §3) or the candidate key; ` +
            `these runs are counted in the control arm`,
        );
      }
    }

    return c.json({
      feature: { id: feature.id, name: feature.name, enabled: stateRow.enabled },
      environment: env.name,
      windowMinutes,
      variants: buildVariantViews(feature, mvWeights).map((v) => ({
        ...v,
        stats: stats.get(v.key) ?? emptyStats(),
      })),
      stats: Object.fromEntries(stats),
      timeseries: series,
      evaluation,
      warnings,
      rollout: rollout ? rolloutView(rollout) : null,
      rolloutActive: rollout !== null && isGuarded(rollout.state),
      audit,
    });
  });

  app.post("/api/configs/:feature/rollouts", async (c) => {
    const actor = actorOf(c);
    const body = createRolloutSchema.parse(await jsonBody(c));
    const env = resolveEnv(body.env);
    const feature = await loadFeature(c.req.param("feature"));
    const option = feature.multivariate_options.find((o) => o.key === body.candidateKey);
    if (!option) {
      throw new HttpError(
        400,
        `no multivariate option with key "${body.candidateKey}" on ${feature.name} (set keys via the mv-options endpoint, infra.md #2–3)`,
      );
    }
    const blocking = await store.findBlockingRollout(feature.name, env.name);
    if (blocking) {
      throw new HttpError(
        409,
        `${feature.name} already has an active rollout (${blocking.id}, state ${blocking.state}) — SPEC: never run two mechanisms on one feature`,
      );
    }
    // An unacknowledged incident must be resolved before a new rollout (keeps it visible).
    const latest = await store.latestVisibleRollout(feature.name, env.name);
    if (latest?.state === "rolled_back") {
      return c.json(
        {
          error: "resolve_required",
          message: `${feature.name} has a rolled-back rollout (${latest.id}) — resolve the incident before starting a new one`,
          rolloutId: latest.id,
        },
        409,
      );
    }
    const steps = body.steps ?? [...DEFAULT_STEPS];
    try {
      validateSteps(steps);
    } catch (e) {
      throw new HttpError(400, `invalid steps: ${(e as Error).message}`);
    }
    const thresholds: GuardrailThresholds = { ...DEFAULT_THRESHOLDS, ...body.thresholds };
    const rollout = await store.createRollout({
      id: randomUUID(),
      feature: feature.name,
      featureId: feature.id,
      environment: env.name,
      candidateKey: body.candidateKey,
      candidateOptionId: option.id,
      mode: "rollout",
      experimentId: null,
      state: "draft",
      stepIndex: 0,
      steps,
      thresholds,
      windowMinutes: body.windowMinutes ?? 10,
      createdBy: actor,
    });
    await store.addAudit({
      rolloutId: rollout.id,
      feature: feature.name,
      environment: env.name,
      actor,
      action: "create_rollout",
      details: { candidateKey: body.candidateKey, steps, thresholds },
    });
    return c.json({ rollout: rolloutView(rollout) }, 201);
  });

  app.post("/api/configs/:feature/experiments", async (c) => {
    const actor = actorOf(c);
    const body = createExperimentSchema.parse(await jsonBody(c));
    const env = resolveEnv(body.env);
    const feature = await loadFeature(c.req.param("feature"));
    const option = feature.multivariate_options.find((o) => o.key === body.candidateKey);
    if (!option) {
      throw new HttpError(400, `no multivariate option with key "${body.candidateKey}"`);
    }
    const blocking = await store.findBlockingRollout(feature.name, env.name);
    if (blocking) {
      throw new HttpError(409, `${feature.name} already has an active rollout (${blocking.id})`);
    }
    const latestExp = await store.latestVisibleRollout(feature.name, env.name);
    if (latestExp?.state === "rolled_back") {
      return c.json(
        {
          error: "resolve_required",
          message: `${feature.name} has a rolled-back rollout (${latestExp.id}) — resolve the incident before starting a new experiment`,
          rolloutId: latestExp.id,
        },
        409,
      );
    }

    // M1: persist the draft FIRST so a crash mid-creation leaves a visible, cancellable row
    // instead of an orphaned Flagsmith experiment. experiment_id is recorded as soon as known.
    const rollout = await store.createRollout({
      id: randomUUID(),
      feature: feature.name,
      featureId: feature.id,
      environment: env.name,
      candidateKey: body.candidateKey,
      candidateOptionId: option.id,
      mode: "experiment",
      experimentId: null,
      state: "draft",
      stepIndex: 0,
      steps: [body.split],
      thresholds: { ...DEFAULT_THRESHOLDS },
      windowMinutes: body.windowMinutes ?? 10,
      createdBy: actor,
    });

    // Metric (idempotent) → experiment → start. On failure the draft is marked errored;
    // a started-but-failed experiment is completed with control to stay safe (D4).
    const metricName = `${feature.name}__quality`;
    let experiment;
    try {
      const metric = await admin.ensureQualityMetric(env.key, metricName, metricName);
      // The experiment's hidden segment must serve the REAL control value of THIS
      // environment to the control arm — not a placeholder string.
      const stateRow = await admin.getEnvFeatureState(env.key, feature.id);
      if (stateRow.feature_state_value === null) {
        throw new Error(`feature ${feature.name} has no control value in ${env.name}`);
      }
      // Flagsmith requires EVERY multivariate option in the rollout: the candidate at the
      // requested split, all others at 0 (rehearsal bug: >2-option features 400'd with
      // "Must include all feature's variants").
      const mvValues = feature.multivariate_options.map((o) => ({
        multivariate_feature_option: o.id,
        percentage_allocation: o.id === option.id ? body.split : 0,
      }));
      experiment = await admin.createExperiment(env.key, {
        feature: feature.id,
        name: `reins: ${feature.name} ${body.candidateKey}`,
        hypothesis: `Candidate "${body.candidateKey}" does not regress quality on ${metricName}.`,
        metrics: [{ metric: metric.id, expected_direction: "increase" }],
        experiment_rollout: {
          enabled: true,
          rollout_percentage: 100,
          feature_state_value: { type: "string", value: stateRow.feature_state_value },
          multivariate_feature_state_values: mvValues,
        },
      });
    } catch (e) {
      await store.updateRollout(
        rollout.id,
        { lastError: `experiment creation failed: ${String(e).slice(0, 400)}` },
        rollout.version,
      );
      throw new HttpError(502, `experiment creation failed; draft rollout ${rollout.id} kept for inspection/cancel: ${String(e)}`);
    }
    // Record the experiment id as soon as it is known.
    await store.updateRollout(rollout.id, { experimentId: experiment.id }, rollout.version);
    const withId = (await store.getRollout(rollout.id))!;
    try {
      await admin.startExperiment(env.key, experiment.id);
    } catch (e) {
      await store.updateRollout(
        withId.id,
        { lastError: `experiment start failed: ${String(e).slice(0, 400)}` },
        withId.version,
      );
      await admin.completeExperiment(env.key, experiment.id, "control").catch(() => {});
      throw new HttpError(502, `experiment start failed; completed with control. Draft rollout ${rollout.id} kept: ${String(e)}`);
    }

    // Single-step plan: start lands in "full" (the experiment's fixed split is live).
    const latest = (await store.getRollout(rollout.id))!;
    const started = await guardLoop.applyEvent(
      latest,
      "start",
      { kind: "human", name: actor },
      { experimentId: experiment.id, split: body.split },
    );
    if (!started.ok) {
      throw new HttpError(500, `experiment started but rollout start failed: ${started.error}`);
    }
    const fresh = await store.getRollout(rollout.id);
    return c.json({ rollout: rolloutView(fresh ?? rollout), experimentId: experiment.id }, 201);
  });

  app.get("/api/rollouts/:id", async (c) => {
    const rollout = await store.getRollout(c.req.param("id"));
    if (!rollout) {
      return c.json({ error: "rollout not found" }, 404);
    }
    const audit = (await store.listAudit(rollout.feature, rollout.environment, 100)).filter(
      (a) => a.rolloutId === rollout.id,
    );
    return c.json({ rollout: rolloutView(rollout), audit });
  });

  app.get("/api/rollouts/:id/experiment-results", async (c) => {
    const rollout = await store.getRollout(c.req.param("id"));
    if (!rollout) {
      return c.json({ error: "rollout not found" }, 404);
    }
    if (rollout.mode !== "experiment" || rollout.experimentId === null) {
      return c.json({ error: "not an experiment-mode rollout" }, 400);
    }
    const env = resolveEnv(rollout.environment);
    const [results, exposures, experiment] = await Promise.all([
      admin.getExperimentResults(env.key, rollout.experimentId),
      admin.getExperimentExposures(env.key, rollout.experimentId),
      admin.getExperiment(env.key, rollout.experimentId),
    ]);
    return c.json({
      experimentId: rollout.experimentId,
      status: experiment.status,
      results,
      exposures,
    });
  });

  const ACTIONS: Record<string, RolloutEvent> = {
    start: "start",
    approve: "approve",
    pause: "pause",
    resume: "resume",
    rollback: "manual_rollback",
    finalize: "finalize",
    resolve: "resolve",
    cancel: "cancel", // L3: abandon a draft so it can't block a feature forever
  };

  for (const [action, event] of Object.entries(ACTIONS)) {
    app.post(`/api/rollouts/:id/${action}`, async (c) => {
      const actor = actorOf(c);
      const rollout = await store.getRollout(c.req.param("id"));
      if (!rollout) {
        return c.json({ error: "rollout not found" }, 404);
      }
      const result = await guardLoop.applyEvent(rollout, event, { kind: "human", name: actor });
      if (!result.ok) {
        return c.json({ error: result.error, code: result.code }, 409);
      }
      return c.json({ rollout: rolloutView(result.rollout) });
    });
  }

  // ------------------------------------------------------------- static console

  const webDist = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "web", "dist");
  if (existsSync(webDist)) {
    app.use("/*", serveStatic({ root: webDist }));
    app.get("/", async (c) => {
      const html = await readFile(path.join(webDist, "index.html"), "utf8");
      return c.html(html);
    });
  }

  return app;
}
