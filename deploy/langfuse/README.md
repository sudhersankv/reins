# Self-hosted Langfuse v3 on Fly.io

Components (all region `sjc`, images pinned):

| App | Image | Size | Public? |
|---|---|---|---|
| `reins-langfuse` | `langfuse/langfuse:3.227.1` | shared-cpu-1x / 2 GB ×1 | https://reins-langfuse.fly.dev |
| `reins-langfuse-worker` | `langfuse/langfuse-worker:3.227.1` | shared-cpu-1x / 2 GB ×1 (+1 standby) | no |
| `reins-langfuse-clickhouse` | `clickhouse/clickhouse-server:25.10.7` | shared-cpu-1x / 2 GB ×1, 10 GB volume | no (`.internal:8123` HTTP, `.internal:9000` native) |
| `reins-langfuse-valkey` | `valkey/valkey:8.1-alpine` | shared-cpu-1x / 512 MB ×1, 1 GB volume | no (`.internal:6379`) |

Plus: database `langfuse` + user `langfuse` on the existing `reins-pg` Fly Managed Postgres
(direct endpoint, `sslmode=require`), and Tigris bucket `reins-langfuse-events`
(`https://fly.storage.tigris.dev`, region `auto`, path-style).

## Deploy order

1. `fly mpg databases create 1zvn90kwv8x0kpew -n langfuse` and
   `fly mpg users create 1zvn90kwv8x0kpew -u langfuse -r schema_admin` (+ `rotate-password`).
2. `fly deploy -c deploy/langfuse/valkey/fly.toml` (REDIS_AUTH secret must be set first:
   `fly secrets set -a reins-langfuse-valkey REDIS_AUTH=...`).
3. `fly deploy -c deploy/langfuse/clickhouse/fly.toml` (`CLICKHOUSE_PASSWORD` secret first).
4. `fly storage create -a reins-langfuse-worker -n reins-langfuse-events --yes` (Tigris; prints creds).
5. `fly deploy -c deploy/langfuse/web/fly.toml` — applies Postgres migrations and headless-init
   (org `reins`, project `reins-demo`, admin user, pk/sk API keys) on first boot.
6. `fly deploy -c deploy/langfuse/worker/fly.toml` — applies ClickHouse migrations on boot
   (needs the web's Postgres schema to exist already).

Verify: `curl https://reins-langfuse.fly.dev/api/public/health` → `{"status":"OK","version":"3.227.1"}`.

## Notes

- Secrets live in Fly secrets + `.env.local` only (DATABASE_URL, SALT, ENCRYPTION_KEY,
  NEXTAUTH_SECRET, CLICKHOUSE_PASSWORD, S3 keys, LANGFUSE_INIT_* keys/password).
- `AUTH_DISABLE_SIGNUP=true` — the sign-up page still renders but submissions return
  `422 {"message":"Sign up is disabled."}`. Login works via the headless-init user.
- Valkey was chosen over `fly redis` (Upstash): Langfuse requires `maxmemory-policy=noeviction`
  and BullMQ is latency-sensitive — a same-region Valkey with AOF is deterministic, cheaper
  (~$4/mo vs $10/mo), and officially supported (Valkey ≥ 8, Langfuse's own Helm default).
- The worker runs one ClickHouse + background migration pass on boot; subsequent boots are no-ops.
