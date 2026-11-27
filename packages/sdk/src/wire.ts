/**
 * Wire types shared with the control service (`apps/control`). The collector stores these rows
 * verbatim, so field names are snake_case and match SPEC §5.1:
 * runs(id, config_key, feature, variant, environment, identity_hash, session_id, latency_ms,
 *      input_tokens, output_tokens, cost_usd, error, score, ts).
 */

/** One AI run as POSTed to the collector. */
export interface RunRecord {
  /** Unique run id (UUID). */
  id: string;
  /** AI config key, e.g. "support_bot". */
  config_key: string;
  /** Flagsmith feature name, e.g. "ai_support_bot". */
  feature: string;
  /** Variant label: the multivariate option key, or "baseline" for code defaults. */
  variant: string;
  /** Deployment environment name, e.g. "development". Configurable in ReinsConfig. */
  environment: string;
  /** SHA-256 hex digest of the identity. Raw identities never leave the SDK host. */
  identity_hash: string;
  session_id: string | null;
  latency_ms: number;
  input_tokens: number | null;
  output_tokens: number | null;
  cost_usd: number | null;
  error: boolean;
  /** Quality score 0..1, when measured. */
  score: number | null;
  /** ISO 8601 timestamp of run end. */
  ts: string;
}

/** Body of POST {collector.url}/v1/runs. */
export interface RunsBatchPayload {
  runs: RunRecord[];
}
