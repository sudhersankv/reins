/**
 * Typed client for the reins-control JSON API (docs/control-api.md).
 * Auth: `Authorization: Bearer <token>` on every /api call; mutating calls
 * additionally send `X-Reins-Actor` (D4) — enforced here, not by callers.
 */

// ---------------------------------------------------------------------------
// domain types (mirror docs/control-api.md exactly)

export interface AIConfigValue {
  reins: 1;
  variant: string;
  model: string;
  prompt: string;
  params?: Record<string, unknown>;
}

export type ParseAIConfigResult =
  | { ok: true; value: AIConfigValue }
  | { ok: false; error: string };

export interface VariantStats {
  runs: number;
  scoredRuns: number;
  meanScore: number | null;
  errorRate: number;
  p95LatencyMs: number;
  meanCostUsd: number | null;
}

export interface GuardrailThresholds {
  qualityDrop: number;
  errorRateIncrease: number;
  latencyMultiplier: number;
  costMultiplier: number;
  minRuns: number;
  minScoredRuns: number;
}

export const DEFAULT_THRESHOLDS: GuardrailThresholds = {
  qualityDrop: 0.1,
  errorRateIncrease: 0.05,
  latencyMultiplier: 1.5,
  costMultiplier: 1.3,
  minRuns: 30,
  minScoredRuns: 30,
};

export interface VariantView {
  key: string;
  optionId: number | null;
  weight: number;
  value: ParseAIConfigResult;
  rawValue: string | null;
}

export interface VariantWithStats extends VariantView {
  stats: VariantStats;
}

export type RolloutState =
  | "draft"
  | "canary"
  | "ramp"
  | "full"
  | "done"
  | "paused"
  | "rolled_back";

export type PendingAction = "set_weight" | "rollback" | "finalize" | "resolve";

export interface Rollout {
  id: string;
  feature: string;
  environment: string;
  candidateKey: string;
  mode: "rollout" | "experiment";
  experimentId: number | null;
  state: RolloutState;
  stepIndex: number;
  steps: number[];
  currentWeight: number;
  thresholds: GuardrailThresholds;
  windowMinutes: number;
  pendingAction: PendingAction | null;
  lastError: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export type GuardrailRule = "quality" | "error_rate" | "latency" | "cost" | "min_runs";

export interface Reason {
  rule: GuardrailRule;
  message: string;
  controlValue: number;
  candidateValue: number;
  threshold: number;
}

export type GuardrailVerdict = "insufficient_data" | "healthy" | "breach";

export interface Evaluation {
  verdict: GuardrailVerdict;
  reasons: Reason[];
  /** When the guard computed this verdict (kept fresh even after a rollback). */
  evaluatedAt?: string;
}

export interface AuditEntry {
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
  bucket: string;
  variant: string;
  runs: number;
  meanScore: number | null;
  errorRate: number;
  p95LatencyMs: number;
  meanCostUsd: number | null;
}

export interface Environment {
  name: string;
  key: string;
}

export interface ConfigSummary {
  id: number;
  name: string;
  enabled: boolean;
  health: "healthy" | "unhealthy";
  variants: VariantView[];
  /** Latest non-done rollout — a rolled-back incident stays visible until resolved. */
  rollout: Rollout | null;
  /** True only when the candidate has live traffic (canary/ramp/full/paused). */
  rolloutActive: boolean;
}

export interface ConfigListResponse {
  environment: string;
  configs: ConfigSummary[];
}

export interface ConfigDetailResponse {
  feature: { id: number; name: string; enabled: boolean };
  environment: string;
  windowMinutes: number;
  variants: VariantWithStats[];
  stats: Record<string, VariantStats>;
  timeseries: TimeseriesBucket[];
  evaluation: Evaluation | null;
  /** Latest non-done rollout — including rolled_back, so an incident stays visible. */
  rollout: Rollout | null;
  rolloutActive: boolean;
  /** Server-side data warnings, e.g. unexpected variant labels in runs. */
  warnings?: string[];
  audit: AuditEntry[];
}

export interface CreateRolloutBody {
  env: string;
  candidateKey: string;
  steps?: number[];
  windowMinutes?: number;
  thresholds?: Partial<GuardrailThresholds>;
}

export interface CreateExperimentBody {
  env: string;
  candidateKey: string;
  split: number;
  windowMinutes?: number;
}

export interface ExperimentResults {
  experimentId: number;
  status: string;
  results: unknown;
  exposures: unknown;
}

/** Session role reported by GET /api/whoami (viewer = read-only demo access). */
export type Role = "admin" | "viewer";

export type RolloutAction =
  | "start"
  | "approve"
  | "pause"
  | "resume"
  | "rollback"
  | "finalize"
  | "resolve"
  | "cancel";

// ---------------------------------------------------------------------------
// client

export interface ApiCredentials {
  baseUrl: string;
  token: string;
  /** Human name recorded in the audit trail. Required for mutating calls (D4). */
  actor: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface ApiClient {
  whoami(): Promise<{ role: Role }>;
  listEnvironments(): Promise<{ environments: Environment[] }>;
  listConfigs(env: string): Promise<ConfigListResponse>;
  getConfig(feature: string, env: string, windowMinutes?: number): Promise<ConfigDetailResponse>;
  createRollout(feature: string, body: CreateRolloutBody): Promise<{ rollout: Rollout }>;
  createExperiment(
    feature: string,
    body: CreateExperimentBody,
  ): Promise<{ rollout: Rollout; experimentId: number }>;
  getRollout(id: string): Promise<{ rollout: Rollout; audit: AuditEntry[] }>;
  getExperimentResults(id: string): Promise<ExperimentResults>;
  rolloutAction(id: string, action: RolloutAction): Promise<{ rollout: Rollout }>;
}

export function createApi(creds: ApiCredentials, fetchImpl?: FetchLike): ApiClient {
  const doFetch: FetchLike = fetchImpl ?? ((input, init) => fetch(input, init));
  const base = creds.baseUrl.replace(/\/+$/, "");

  async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${creds.token}`,
    };
    if (method !== "GET") {
      // D4: every mutating call records the human who asked for it.
      headers["X-Reins-Actor"] = creds.actor;
    }
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    const res = await doFetch(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data: unknown = null;
    if (text !== "") {
      try {
        data = JSON.parse(text);
      } catch {
        throw new ApiError(res.status, "invalid_json", text.slice(0, 200));
      }
    }
    if (!res.ok) {
      const errObj = (data ?? {}) as { error?: string; message?: string };
      throw new ApiError(
        res.status,
        errObj.error ?? `http_${res.status}`,
        errObj.message ?? errObj.error ?? `request failed with ${res.status}`,
      );
    }
    return data as T;
  }

  return {
    whoami: () => request("GET", "/api/whoami"),
    listEnvironments: () => request("GET", "/api/environments"),
    listConfigs: (env) => request("GET", `/api/configs?env=${encodeURIComponent(env)}`),
    getConfig: (feature, env, windowMinutes = 60) =>
      request(
        "GET",
        `/api/configs/${encodeURIComponent(feature)}?env=${encodeURIComponent(env)}&window=${windowMinutes}`,
      ),
    createRollout: (feature, body) =>
      request("POST", `/api/configs/${encodeURIComponent(feature)}/rollouts`, body),
    createExperiment: (feature, body) =>
      request("POST", `/api/configs/${encodeURIComponent(feature)}/experiments`, body),
    getRollout: (id) => request("GET", `/api/rollouts/${encodeURIComponent(id)}`),
    getExperimentResults: (id) =>
      request("GET", `/api/rollouts/${encodeURIComponent(id)}/experiment-results`),
    rolloutAction: (id, action) =>
      request("POST", `/api/rollouts/${encodeURIComponent(id)}/${action}`),
  };
}
