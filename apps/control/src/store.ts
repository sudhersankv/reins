/**
 * Persistence for the control service: collected runs, rollout state and the audit trail.
 * `PostgresStore` is used in production (Fly Managed Postgres, database `reins`);
 * `InMemoryStore` backs tests. SQL migrations live in ../migrations and apply idempotently.
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import type { RunRecord } from "reins/wire";
import type { GuardrailThresholds, VariantStats } from "./guardrails.js";
import { emptyStats } from "./guardrails.js";
import type { DriftBaseline } from "./drift.js";
import type { RolloutState } from "./rollout-machine.js";

export type RolloutMode = "rollout" | "experiment";

export interface RolloutRow {
  id: string;
  feature: string;
  /** Flagsmith numeric feature id (avoids name→id lookups in the guard loop). */
  featureId: number;
  /** Flagsmith environment NAME (e.g. "Development"). Runs match case-insensitively. */
  environment: string;
  candidateKey: string;
  candidateOptionId: number;
  mode: RolloutMode;
  experimentId: number | null;
  state: RolloutState;
  stepIndex: number;
  steps: number[];
  thresholds: GuardrailThresholds;
  windowMinutes: number;
  pausedFrom: RolloutState | null;
  /** Unapplied side effects from a transition; retried by the guard loop until null. */
  pendingAction:
    | "set_weight"
    | "rollback"
    | "finalize"
    | "resolve"
    | "pause_experiment"
    | "resume_experiment"
    | null;
  /** Details for the pending action, e.g. breach reasons for the Feature Health text. */
  pendingDetails: Record<string, unknown> | null;
  lastError: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  /** Optimistic-concurrency token (H1); incremented on every successful update. */
  version: number;
  /** What Reins last applied to Flagsmith (drift detection); null for pre-drift rows. */
  baseline: DriftBaseline | null;
}

export interface NewRollout {
  id: string;
  feature: string;
  featureId: number;
  environment: string;
  candidateKey: string;
  candidateOptionId: number;
  mode: RolloutMode;
  experimentId: number | null;
  state: RolloutState;
  stepIndex: number;
  steps: number[];
  thresholds: GuardrailThresholds;
  windowMinutes: number;
  createdBy: string;
}

export interface RolloutPatch {
  state?: RolloutState;
  stepIndex?: number;
  pausedFrom?: RolloutState | null;
  experimentId?: number | null;
  pendingAction?:
    | "set_weight"
    | "rollback"
    | "finalize"
    | "resolve"
    | "pause_experiment"
    | "resume_experiment"
    | null;
  pendingDetails?: Record<string, unknown> | null;
  baseline?: DriftBaseline | null;
  lastError?: string | null;
}

export interface AuditRow {
  id: number;
  rolloutId: string | null;
  feature: string;
  environment: string | null;
  ts: string;
  actor: string;
  action: string;
  details: Record<string, unknown>;
}

export interface TimeseriesBucket {
  /** ISO timestamp of the minute bucket. */
  bucket: string;
  variant: string;
  runs: number;
  meanScore: number | null;
  errorRate: number;
  p95LatencyMs: number;
  meanCostUsd: number | null;
}

/**
 * Handle to a held guard-loop advisory lock (L4). `onError` fires when the lock's
 * database connection dies; the loop then stops ticking and re-acquires with backoff.
 */
export interface LoopLock {
  release(): Promise<void>;
  onError(handler: (err: Error) => void): void;
}

export interface ControlStore {
  /** Apply pending SQL migrations (no-op for the in-memory store). */
  migrate(): Promise<void>;
  /** Insert run records; returns the number stored (duplicates skipped). */
  insertRuns(runs: RunRecord[]): Promise<number>;
  /** Per-variant stats over the last `windowMinutes`. */
  statsPerVariant(
    feature: string,
    environment: string,
    windowMinutes: number,
  ): Promise<Map<string, VariantStats>>;
  /**
   * Aggregate stats over ALL variants except `excludeVariant` — the guard's control arm
   * (M2): any run in the window that is not the candidate counts as baseline traffic.
   */
  statsExcludingVariant(
    feature: string,
    environment: string,
    windowMinutes: number,
    excludeVariant: string,
  ): Promise<VariantStats>;
  /** Per-minute per-variant stats over the window, for console charts. */
  timeseries(
    feature: string,
    environment: string,
    windowMinutes: number,
  ): Promise<TimeseriesBucket[]>;
  createRollout(rollout: NewRollout): Promise<RolloutRow>;
  getRollout(id: string): Promise<RolloutRow | null>;
  /**
   * Optimistic update (H1): applies only when the stored version equals `expectedVersion`;
   * returns true when the row was updated (and its version incremented), false on conflict.
   */
  updateRollout(id: string, patch: RolloutPatch, expectedVersion: number): Promise<boolean>;
  /** Rollouts the guard loop must look at: guarded states, or unapplied side effects. */
  listGuardableRollouts(): Promise<RolloutRow[]>;
  /** Non-terminal rollout on this feature+environment (blocks creating another), if any. */
  findBlockingRollout(feature: string, environment: string): Promise<RolloutRow | null>;
  /**
   * Latest rollout on this feature+environment that is still VISIBLE: not `done` (cancel
   * lands in done). Includes `rolled_back` — an incident stays on screen until a human
   * resolves it.
   */
  latestVisibleRollout(feature: string, environment: string): Promise<RolloutRow | null>;
  addAudit(entry: {
    rolloutId: string | null;
    feature: string;
    environment: string | null;
    actor: string;
    action: string;
    details: Record<string, unknown>;
  }): Promise<void>;
  listAudit(feature: string, environment: string | null, limit: number): Promise<AuditRow[]>;
  /**
   * Try to take the guard-loop advisory lock. Returns the lock handle, or null when
   * another instance holds it. Only one instance may run the loop (fly.toml runs one machine).
   */
  acquireLoopLock(): Promise<LoopLock | null>;
  close(): Promise<void>;
}

// ---------------------------------------------------------------------------
// Postgres

const MIGRATIONS_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "migrations",
);

const ADVISORY_LOCK_KEY = 0x5245494e; // "REIN"

interface PgClient {
  query(text: string, params?: unknown[]): Promise<pg.QueryResult>;
  release(): void;
}

export class PostgresStore implements ControlStore {
  private readonly pool: pg.Pool;
  private readonly lockKey: number;
  private lockClient: PgClient | null = null;

  constructor(
    databaseUrl: string,
    opts: { schema?: string; lockKey?: number } = {},
  ) {
    this.lockKey = opts.lockKey ?? ADVISORY_LOCK_KEY;
    this.pool = new pg.Pool({
      connectionString: databaseUrl,
      max: 5,
      // Tests use a throwaway schema (see test/postgres.test.ts).
      ...(opts.schema ? { options: `-c search_path=${opts.schema}` } : {}),
      // The MPG direct endpoint requires TLS; the local `fly mpg proxy` tunnel terminates
      // TLS itself, so ssl is disabled when the URL says sslmode=disable.
    });
  }

  async migrate(): Promise<void> {
    await this.pool.query(
      `CREATE TABLE IF NOT EXISTS _migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`,
    );
    const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();
    for (const file of files) {
      const applied = await this.pool.query(`SELECT 1 FROM _migrations WHERE name = $1`, [file]);
      if (applied.rowCount && applied.rowCount > 0) {
        continue;
      }
      const sql = await readFile(path.join(MIGRATIONS_DIR, file), "utf8");
      const client = await this.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(sql);
        await client.query(`INSERT INTO _migrations (name) VALUES ($1)`, [file]);
        await client.query("COMMIT");
      } catch (e) {
        await client.query("ROLLBACK");
        throw e;
      } finally {
        client.release();
      }
    }
  }

  async insertRuns(runs: RunRecord[]): Promise<number> {
    if (runs.length === 0) {
      return 0;
    }
    let inserted = 0;
    // Chunked multi-row insert; ON CONFLICT keeps re-deliveries idempotent.
    const chunkSize = 200;
    for (let i = 0; i < runs.length; i += chunkSize) {
      const chunk = runs.slice(i, i + chunkSize);
      const values: string[] = [];
      const params: unknown[] = [];
      chunk.forEach((r, j) => {
        const b = j * 14;
        values.push(
          `($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6}, $${b + 7}, $${b + 8}, $${b + 9}, $${b + 10}, $${b + 11}, $${b + 12}, $${b + 13}, $${b + 14})`,
        );
        params.push(
          r.id,
          r.config_key,
          r.feature,
          r.variant,
          r.environment,
          r.identity_hash,
          r.session_id,
          r.latency_ms,
          r.input_tokens,
          r.output_tokens,
          r.cost_usd,
          r.error,
          r.score,
          r.ts,
        );
      });
      const res = await this.pool.query(
        `INSERT INTO runs (id, config_key, feature, variant, environment, identity_hash, session_id,
           latency_ms, input_tokens, output_tokens, cost_usd, error, score, ts)
         VALUES ${values.join(", ")} ON CONFLICT (id) DO NOTHING`,
        params,
      );
      inserted += res.rowCount ?? 0;
    }
    return inserted;
  }

  async statsPerVariant(
    feature: string,
    environment: string,
    windowMinutes: number,
  ): Promise<Map<string, VariantStats>> {
    const res = await this.pool.query<{
      variant: string;
      runs: string;
      scored_runs: string;
      mean_score: string | null;
      error_rate: string;
      p95_latency_ms: string | null;
      mean_cost_usd: string | null;
    }>(
      `SELECT variant,
              count(*)::text AS runs,
              count(score)::text AS scored_runs,
              avg(score)::text AS mean_score,
              avg(CASE WHEN error THEN 1.0 ELSE 0.0 END)::text AS error_rate,
              percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms)::text AS p95_latency_ms,
              avg(cost_usd)::text AS mean_cost_usd
         FROM runs
        WHERE feature = $1 AND lower(environment) = lower($2)
          AND ts >= now() - make_interval(mins => $3)
        GROUP BY variant`,
      [feature, environment, windowMinutes],
    );
    const map = new Map<string, VariantStats>();
    for (const row of res.rows) {
      map.set(row.variant, {
        runs: Number(row.runs),
        scoredRuns: Number(row.scored_runs),
        meanScore: row.mean_score === null ? null : Number(row.mean_score),
        errorRate: Number(row.error_rate),
        p95LatencyMs: row.p95_latency_ms === null ? 0 : Number(row.p95_latency_ms),
        meanCostUsd: row.mean_cost_usd === null ? null : Number(row.mean_cost_usd),
      });
    }
    return map;
  }

  async statsExcludingVariant(
    feature: string,
    environment: string,
    windowMinutes: number,
    excludeVariant: string,
  ): Promise<VariantStats> {
    const res = await this.pool.query<{
      runs: string;
      scored_runs: string;
      mean_score: string | null;
      error_rate: string | null;
      p95_latency_ms: string | null;
      mean_cost_usd: string | null;
    }>(
      `SELECT count(*)::text AS runs,
              count(score)::text AS scored_runs,
              avg(score)::text AS mean_score,
              avg(CASE WHEN error THEN 1.0 ELSE 0.0 END)::text AS error_rate,
              percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms)::text AS p95_latency_ms,
              avg(cost_usd)::text AS mean_cost_usd
         FROM runs
        WHERE feature = $1 AND lower(environment) = lower($2)
          AND ts >= now() - make_interval(mins => $3)
          AND variant <> $4`,
      [feature, environment, windowMinutes, excludeVariant],
    );
    const row = res.rows[0];
    if (!row || Number(row.runs) === 0) {
      return emptyStats();
    }
    return {
      runs: Number(row.runs),
      scoredRuns: Number(row.scored_runs),
      meanScore: row.mean_score === null ? null : Number(row.mean_score),
      errorRate: row.error_rate === null ? 0 : Number(row.error_rate),
      p95LatencyMs: row.p95_latency_ms === null ? 0 : Number(row.p95_latency_ms),
      meanCostUsd: row.mean_cost_usd === null ? null : Number(row.mean_cost_usd),
    };
  }

  async timeseries(
    feature: string,
    environment: string,
    windowMinutes: number,
  ): Promise<TimeseriesBucket[]> {
    const res = await this.pool.query<{
      bucket: Date;
      variant: string;
      runs: string;
      mean_score: string | null;
      error_rate: string;
      p95_latency_ms: string | null;
      mean_cost_usd: string | null;
    }>(
      `SELECT date_trunc('minute', ts) AS bucket, variant,
              count(*)::text AS runs,
              avg(score)::text AS mean_score,
              avg(CASE WHEN error THEN 1.0 ELSE 0.0 END)::text AS error_rate,
              percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms)::text AS p95_latency_ms,
              avg(cost_usd)::text AS mean_cost_usd
         FROM runs
        WHERE feature = $1 AND lower(environment) = lower($2)
          AND ts >= now() - make_interval(mins => $3)
        GROUP BY 1, 2 ORDER BY 1`,
      [feature, environment, windowMinutes],
    );
    return res.rows.map((row) => ({
      bucket: row.bucket.toISOString(),
      variant: row.variant,
      runs: Number(row.runs),
      meanScore: row.mean_score === null ? null : Number(row.mean_score),
      errorRate: Number(row.error_rate),
      p95LatencyMs: row.p95_latency_ms === null ? 0 : Number(row.p95_latency_ms),
      meanCostUsd: row.mean_cost_usd === null ? null : Number(row.mean_cost_usd),
    }));
  }

  private rowToRollout(row: Record<string, unknown>): RolloutRow {
    return {
      id: row["id"] as string,
      feature: row["feature"] as string,
      featureId: Number(row["feature_id"]),
      environment: row["environment"] as string,
      candidateKey: row["candidate_key"] as string,
      candidateOptionId: Number(row["candidate_option_id"]),
      mode: row["mode"] as RolloutMode,
      experimentId: row["experiment_id"] === null ? null : Number(row["experiment_id"]),
      state: row["state"] as RolloutState,
      stepIndex: Number(row["step_index"]),
      steps: row["steps"] as number[],
      thresholds: row["thresholds"] as GuardrailThresholds,
      windowMinutes: Number(row["window_minutes"]),
      pausedFrom: (row["paused_from"] as RolloutState | null) ?? null,
      pendingAction: (row["pending_action"] as RolloutRow["pendingAction"]) ?? null,
      pendingDetails: (row["pending_details"] as Record<string, unknown> | null) ?? null,
      lastError: (row["last_error"] as string | null) ?? null,
      createdBy: row["created_by"] as string,
      createdAt: (row["created_at"] as Date).toISOString(),
      updatedAt: (row["updated_at"] as Date).toISOString(),
      version: Number(row["version"] ?? 0),
      baseline: (row["baseline"] as DriftBaseline | null) ?? null,
    };
  }

  async createRollout(r: NewRollout): Promise<RolloutRow> {
    await this.pool.query(
      `INSERT INTO rollouts (id, feature, feature_id, environment, candidate_key, candidate_option_id, mode,
         experiment_id, state, step_index, steps, thresholds, window_minutes, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [
        r.id,
        r.feature,
        r.featureId,
        r.environment,
        r.candidateKey,
        r.candidateOptionId,
        r.mode,
        r.experimentId,
        r.state,
        r.stepIndex,
        JSON.stringify(r.steps),
        JSON.stringify(r.thresholds),
        r.windowMinutes,
        r.createdBy,
      ],
    );
    const created = await this.getRollout(r.id);
    if (!created) {
      throw new Error("rollout insert failed");
    }
    return created;
  }

  async getRollout(id: string): Promise<RolloutRow | null> {
    const res = await this.pool.query(`SELECT * FROM rollouts WHERE id = $1`, [id]);
    return res.rows[0] ? this.rowToRollout(res.rows[0]) : null;
  }

  async updateRollout(id: string, patch: RolloutPatch, expectedVersion: number): Promise<boolean> {
    const sets: string[] = [];
    const params: unknown[] = [];
    const add = (sql: string, value: unknown) => {
      params.push(value);
      sets.push(`${sql} = $${params.length}`);
    };
    if (patch.state !== undefined) add("state", patch.state);
    if (patch.stepIndex !== undefined) add("step_index", patch.stepIndex);
    if (patch.pausedFrom !== undefined) add("paused_from", patch.pausedFrom);
    if (patch.experimentId !== undefined) add("experiment_id", patch.experimentId);
    if (patch.pendingAction !== undefined) add("pending_action", patch.pendingAction);
    if (patch.pendingDetails !== undefined) {
      add("pending_details", patch.pendingDetails === null ? null : JSON.stringify(patch.pendingDetails));
    }
    if (patch.baseline !== undefined) {
      add("baseline", patch.baseline === null ? null : JSON.stringify(patch.baseline));
    }
    if (patch.lastError !== undefined) add("last_error", patch.lastError);
    if (sets.length === 0) {
      return true;
    }
    sets.push("version = version + 1", "updated_at = now()");
    params.push(id, expectedVersion);
    const res = await this.pool.query(
      `UPDATE rollouts SET ${sets.join(", ")} WHERE id = $${params.length - 1} AND version = $${params.length}`,
      params,
    );
    return (res.rowCount ?? 0) === 1;
  }

  async listGuardableRollouts(): Promise<RolloutRow[]> {
    const res = await this.pool.query(
      `SELECT * FROM rollouts
        WHERE state IN ('canary','ramp','full','paused') OR pending_action IS NOT NULL
        ORDER BY created_at`,
    );
    return res.rows.map((r) => this.rowToRollout(r as Record<string, unknown>));
  }

  async findBlockingRollout(feature: string, environment: string): Promise<RolloutRow | null> {
    const res = await this.pool.query(
      `SELECT * FROM rollouts
        WHERE feature = $1 AND lower(environment) = lower($2)
          AND state IN ('draft','canary','ramp','full','paused')
        ORDER BY created_at DESC LIMIT 1`,
      [feature, environment],
    );
    return res.rows[0] ? this.rowToRollout(res.rows[0]) : null;
  }

  async latestVisibleRollout(feature: string, environment: string): Promise<RolloutRow | null> {
    const res = await this.pool.query(
      `SELECT * FROM rollouts
        WHERE feature = $1 AND lower(environment) = lower($2) AND state <> 'done'
        ORDER BY created_at DESC LIMIT 1`,
      [feature, environment],
    );
    return res.rows[0] ? this.rowToRollout(res.rows[0]) : null;
  }

  async addAudit(entry: {
    rolloutId: string | null;
    feature: string;
    environment: string | null;
    actor: string;
    action: string;
    details: Record<string, unknown>;
  }): Promise<void> {
    await this.pool.query(
      `INSERT INTO audit (rollout_id, feature, environment, actor, action, details)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [
        entry.rolloutId,
        entry.feature,
        entry.environment,
        entry.actor,
        entry.action,
        JSON.stringify(entry.details),
      ],
    );
  }

  async listAudit(feature: string, environment: string | null, limit: number): Promise<AuditRow[]> {
    const params: unknown[] = [feature];
    let envClause = "";
    if (environment !== null) {
      params.push(environment);
      envClause = `AND lower(environment) = lower($${params.length})`;
    }
    params.push(limit);
    const res = await this.pool.query(
      `SELECT * FROM audit WHERE feature = $1 ${envClause} ORDER BY id DESC LIMIT $${params.length}`,
      params,
    );
    return res.rows.map((row) => ({
      id: Number(row["id"]),
      rolloutId: (row["rollout_id"] as string | null) ?? null,
      feature: row["feature"] as string,
      environment: (row["environment"] as string | null) ?? null,
      ts: (row["ts"] as Date).toISOString(),
      actor: row["actor"] as string,
      action: row["action"] as string,
      details: row["details"] as Record<string, unknown>,
    }));
  }

  async acquireLoopLock(): Promise<LoopLock | null> {
    const client = (await this.pool.connect()) as PgClient;
    const res = await client.query(`SELECT pg_try_advisory_lock($1) AS got`, [this.lockKey]);
    const got = (res as pg.QueryResult).rows[0] as { got: boolean } | undefined;
    if (!got?.got) {
      client.release();
      return null;
    }
    this.lockClient = client;
    return {
      release: async () => {
        try {
          await client.query(`SELECT pg_advisory_unlock($1)`, [this.lockKey]);
        } finally {
          client.release();
          if (this.lockClient === client) {
            this.lockClient = null;
          }
        }
      },
      // pg.Client is an EventEmitter; it emits 'error' when the connection dies.
      onError: (handler) => {
        (client as unknown as { on(event: string, h: (e: Error) => void): void }).on(
          "error",
          handler,
        );
      },
    };
  }

  async close(): Promise<void> {
    this.lockClient?.release();
    this.lockClient = null;
    await this.pool.end();
  }
}

// ---------------------------------------------------------------------------
// in-memory (tests)

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) {
    return 0;
  }
  const rank = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  const lower = sorted[lo]!;
  const upper = sorted[hi]!;
  return lower + (upper - lower) * (rank - lo);
}

export function computeStats(runs: RunRecord[]): VariantStats {
  if (runs.length === 0) {
    return emptyStats();
  }
  const scored = runs.filter((r) => r.score !== null);
  const costs = runs.filter((r) => r.cost_usd !== null);
  const latencies = runs.map((r) => r.latency_ms).sort((a, b) => a - b);
  return {
    runs: runs.length,
    scoredRuns: scored.length,
    meanScore:
      scored.length === 0
        ? null
        : scored.reduce((acc, r) => acc + (r.score ?? 0), 0) / scored.length,
    errorRate: runs.filter((r) => r.error).length / runs.length,
    p95LatencyMs: percentile(latencies, 95),
    meanCostUsd:
      costs.length === 0
        ? null
        : costs.reduce((acc, r) => acc + (r.cost_usd ?? 0), 0) / costs.length,
  };
}

export class InMemoryStore implements ControlStore {
  readonly runs: RunRecord[] = [];
  readonly rollouts = new Map<string, RolloutRow>();
  readonly audit: AuditRow[] = [];
  private auditSeq = 1;
  /** Tests can move time; defaults to real now. */
  now: () => Date = () => new Date();

  async migrate(): Promise<void> {}

  async insertRuns(runs: RunRecord[]): Promise<number> {
    let inserted = 0;
    for (const r of runs) {
      if (!this.runs.some((existing) => existing.id === r.id)) {
        this.runs.push(r);
        inserted += 1;
      }
    }
    return inserted;
  }

  private windowRuns(feature: string, environment: string, windowMinutes: number): RunRecord[] {
    const cutoff = this.now().getTime() - windowMinutes * 60_000;
    return this.runs.filter(
      (r) =>
        r.feature === feature &&
        r.environment.toLowerCase() === environment.toLowerCase() &&
        Date.parse(r.ts) >= cutoff,
    );
  }

  async statsPerVariant(
    feature: string,
    environment: string,
    windowMinutes: number,
  ): Promise<Map<string, VariantStats>> {
    const byVariant = new Map<string, RunRecord[]>();
    for (const r of this.windowRuns(feature, environment, windowMinutes)) {
      const list = byVariant.get(r.variant) ?? [];
      list.push(r);
      byVariant.set(r.variant, list);
    }
    const out = new Map<string, VariantStats>();
    for (const [variant, list] of byVariant) {
      out.set(variant, computeStats(list));
    }
    return out;
  }

  async statsExcludingVariant(
    feature: string,
    environment: string,
    windowMinutes: number,
    excludeVariant: string,
  ): Promise<VariantStats> {
    const runs = this.windowRuns(feature, environment, windowMinutes).filter(
      (r) => r.variant !== excludeVariant,
    );
    return computeStats(runs);
  }

  async timeseries(
    feature: string,
    environment: string,
    windowMinutes: number,
  ): Promise<TimeseriesBucket[]> {
    const buckets = new Map<string, Map<string, RunRecord[]>>();
    for (const r of this.windowRuns(feature, environment, windowMinutes)) {
      const d = new Date(Date.parse(r.ts));
      d.setSeconds(0, 0);
      const bucket = d.toISOString();
      const byVariant = buckets.get(bucket) ?? new Map<string, RunRecord[]>();
      const list = byVariant.get(r.variant) ?? [];
      list.push(r);
      byVariant.set(r.variant, list);
      buckets.set(bucket, byVariant);
    }
    const out: TimeseriesBucket[] = [];
    for (const [bucket, byVariant] of buckets) {
      for (const [variant, list] of byVariant) {
        const stats = computeStats(list);
        out.push({
          bucket,
          variant,
          runs: stats.runs,
          meanScore: stats.meanScore,
          errorRate: stats.errorRate,
          p95LatencyMs: stats.p95LatencyMs,
          meanCostUsd: stats.meanCostUsd,
        });
      }
    }
    return out.sort((a, b) => a.bucket.localeCompare(b.bucket));
  }

  async createRollout(r: NewRollout): Promise<RolloutRow> {
    const now = this.now().toISOString();
    const row: RolloutRow = {
      ...r,
      pausedFrom: null,
      pendingAction: null,
      pendingDetails: null,
      lastError: null,
      createdAt: now,
      updatedAt: now,
      version: 0,
      baseline: null,
    };
    this.rollouts.set(r.id, row);
    return structuredClone(row);
  }

  async getRollout(id: string): Promise<RolloutRow | null> {
    const row = this.rollouts.get(id);
    return row ? structuredClone(row) : null;
  }

  async updateRollout(id: string, patch: RolloutPatch, expectedVersion: number): Promise<boolean> {
    const row = this.rollouts.get(id);
    if (!row) {
      throw new Error(`rollout ${id} not found`);
    }
    if (row.version !== expectedVersion) {
      return false;
    }
    if (patch.state !== undefined) row.state = patch.state;
    if (patch.stepIndex !== undefined) row.stepIndex = patch.stepIndex;
    if (patch.pausedFrom !== undefined) row.pausedFrom = patch.pausedFrom;
    if (patch.experimentId !== undefined) row.experimentId = patch.experimentId;
    if (patch.pendingAction !== undefined) row.pendingAction = patch.pendingAction;
    if (patch.pendingDetails !== undefined) row.pendingDetails = patch.pendingDetails;
    if (patch.baseline !== undefined) row.baseline = patch.baseline;
    if (patch.lastError !== undefined) row.lastError = patch.lastError;
    row.version += 1;
    row.updatedAt = this.now().toISOString();
    return true;
  }

  async listGuardableRollouts(): Promise<RolloutRow[]> {
    return [...this.rollouts.values()]
      .filter(
        (r) =>
          ["canary", "ramp", "full", "paused"].includes(r.state) || r.pendingAction !== null,
      )
      .map((r) => structuredClone(r));
  }

  async findBlockingRollout(feature: string, environment: string): Promise<RolloutRow | null> {
    const blocking = [...this.rollouts.values()].filter(
      (r) =>
        r.feature === feature &&
        r.environment.toLowerCase() === environment.toLowerCase() &&
        ["draft", "canary", "ramp", "full", "paused"].includes(r.state),
    );
    return blocking.length > 0 ? structuredClone(blocking[blocking.length - 1]!) : null;
  }

  async latestVisibleRollout(feature: string, environment: string): Promise<RolloutRow | null> {
    const visible = [...this.rollouts.values()].filter(
      (r) =>
        r.feature === feature &&
        r.environment.toLowerCase() === environment.toLowerCase() &&
        r.state !== "done",
    );
    return visible.length > 0 ? structuredClone(visible[visible.length - 1]!) : null;
  }

  async addAudit(entry: {
    rolloutId: string | null;
    feature: string;
    environment: string | null;
    actor: string;
    action: string;
    details: Record<string, unknown>;
  }): Promise<void> {
    this.audit.push({
      id: this.auditSeq++,
      rolloutId: entry.rolloutId,
      feature: entry.feature,
      environment: entry.environment,
      ts: this.now().toISOString(),
      actor: entry.actor,
      action: entry.action,
      details: entry.details,
    });
  }

  async listAudit(feature: string, environment: string | null, limit: number): Promise<AuditRow[]> {
    return this.audit
      .filter(
        (a) =>
          a.feature === feature &&
          (environment === null || a.environment?.toLowerCase() === environment.toLowerCase()),
      )
      .sort((a, b) => b.id - a.id)
      .slice(0, limit)
      .map((a) => structuredClone(a));
  }

  async acquireLoopLock(): Promise<LoopLock | null> {
    return { release: async () => {}, onError: () => {} };
  }

  async close(): Promise<void> {}
}
