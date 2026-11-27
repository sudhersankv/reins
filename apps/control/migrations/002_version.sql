-- Optimistic concurrency for rollouts (H1): every update carries the expected version and
-- increments it, so a concurrent writer loses the race instead of silently overwriting.
ALTER TABLE rollouts ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 0;
