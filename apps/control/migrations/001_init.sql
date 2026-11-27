-- Reins control service schema (SPEC §5.1 + rollout state + audit). Idempotent.

CREATE TABLE IF NOT EXISTS runs (
  id            uuid PRIMARY KEY,
  config_key    text        NOT NULL,
  feature       text        NOT NULL,
  variant       text        NOT NULL,
  environment   text        NOT NULL,
  identity_hash text        NOT NULL,
  session_id    text,
  latency_ms    double precision NOT NULL,
  input_tokens  integer,
  output_tokens integer,
  cost_usd      double precision,
  error         boolean     NOT NULL,
  score         double precision,
  ts            timestamptz NOT NULL,
  received_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS runs_window_idx
  ON runs (feature, environment, variant, ts);

CREATE TABLE IF NOT EXISTS rollouts (
  id                   uuid PRIMARY KEY,
  feature              text        NOT NULL, -- feature name, e.g. "ai_support_bot"
  feature_id           integer     NOT NULL, -- Flagsmith numeric feature id
  environment          text        NOT NULL, -- Flagsmith environment name, e.g. "Development"
  candidate_key        text        NOT NULL, -- multivariate option key of the candidate
  candidate_option_id  integer     NOT NULL, -- Flagsmith multivariate option id
  mode                 text        NOT NULL DEFAULT 'rollout'
                       CHECK (mode IN ('rollout', 'experiment')),
  experiment_id        integer,
  state                text        NOT NULL,
  step_index           integer     NOT NULL DEFAULT 0,
  steps                jsonb       NOT NULL,
  thresholds           jsonb       NOT NULL,
  window_minutes       integer     NOT NULL DEFAULT 10,
  paused_from          text,
  -- Crash-safe side-effect tracking: when a transition's Flagsmith calls fail (or the
  -- process dies mid-apply), pending_action stays set and the guard loop retries it.
  pending_action       text,       -- 'set_weight' | 'rollback' | 'finalize' | 'resolve'
                                    -- | 'pause_experiment' | 'resume_experiment' | null
  pending_details      jsonb,      -- weight for set_weight; breach reasons for rollback health text
  last_error           text,
  created_by           text        NOT NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS rollouts_active_idx
  ON rollouts (feature, environment) WHERE state IN ('draft','canary','ramp','full','paused');

CREATE TABLE IF NOT EXISTS audit (
  id         bigserial PRIMARY KEY,
  rollout_id uuid,
  feature    text        NOT NULL,
  environment text,
  ts         timestamptz NOT NULL DEFAULT now(),
  actor      text        NOT NULL, -- human name from X-Reins-Actor, or "system"
  action     text        NOT NULL,
  details    jsonb       NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS audit_feature_idx ON audit (feature, ts DESC);
