-- Drift detection: what Reins last applied to Flagsmith (weights, enabled, value hashes,
-- option set). Captured at start, updated after each applied weight change and on
-- drift-accepted resume. NULL for rollouts created before this column existed.
ALTER TABLE rollouts ADD COLUMN IF NOT EXISTS baseline jsonb;
