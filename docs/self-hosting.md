# Self-hosting Reins on Fly.io — one command

Get the full self-hosted Reins stack — **Flagsmith** (flags + experiments), the **Reins control
service** (collector + guard loop + console), and optionally **Langfuse** (prompts + traces) —
running on your own Fly.io account. Everything (flags, experiments, prompts, traces) stays on
infrastructure you own.

```powershell
node scripts/deploy-fly.mjs --prefix <name> [--region sjc] [--with-langfuse] [--org personal] [--yes]
```

## Prerequisites

| Requirement | Check |
|---|---|
| Node.js 22+ | `node --version` |
| Fly CLI (`flyctl`) | `fly version` — <https://fly.io/docs/flyctl/install/> |
| A Fly.io account, logged in | `fly auth login` then `fly auth whoami` |
| This repository cloned | `git clone <repo>` — the script deploys from the repo root |

No Docker, no local builds: Flagsmith/Langfuse deploy from pinned public images, and the control
service builds on Fly's remote builder.

## The one command

```powershell
# core stack (Flagsmith + control service)
node scripts/deploy-fly.mjs --prefix acme --yes

# include the Langfuse v3 stack (web, worker, ClickHouse, Valkey, Tigris bucket)
node scripts/deploy-fly.mjs --prefix acme --with-langfuse --yes
```

`--prefix` becomes the name of every resource: `<prefix>-flagsmith`, `<prefix>-control`,
`<prefix>-pg`, and (with Langfuse) `<prefix>-langfuse(-worker|-clickhouse|-valkey)`.
It must match `^[a-z][a-z0-9-]{1,20}$` and be unique in your Fly org. The prefix `reins`
(and `reins-*`) is hard-blocked to protect the authors' demo stack.

The run takes **~10–15 minutes** (mostly Managed Postgres provisioning and remote builds) and is
**idempotent**: if it fails or you Ctrl-C, just re-run the same command. Progress lives in
`.reins-deploy/<prefix>.json` (contains credentials — private, gitignored); each completed step is
skipped on the next run.

## What you get

| Resource | What | Public URL |
|---|---|---|
| Fly Managed Postgres `<prefix>-pg` | PG 16, Basic plan; databases + users `flagsmith`, `reins` (+ `langfuse`) | — (private, `direct.<id>.flympg.net`) |
| `<prefix>-flagsmith` | official `flagsmith/flagsmith:2.295.2` — app (serve) + worker (task processor), Experimentation enabled | `https://<prefix>-flagsmith.fly.dev` |
| `<prefix>-control` | Reins control service (collector `/v1/runs`, guard loop, console API), exactly 1 machine | `https://<prefix>-control.fly.dev` |
| `<prefix>-langfuse*` (optional) | `langfuse/langfuse(-worker):3.227.1`, ClickHouse 25.10.7, Valkey 8.1, Tigris bucket | `https://<prefix>-langfuse.fly.dev` |

Bootstrapped automatically, exactly as verified in `docs/infra.md`:

- Flagsmith admin user (random password, Django superuser), org `Reins`, project `Reins Demo`,
  environments `Development` + `Production`, server-side keys, org master API key.
- "Flagsmith database" experimentation **warehouse enabled in both environments** via the Admin API.
- **Feature Health** Webhook provider created (the guard posts unhealthy/healthy events there).
- `PREVENT_SIGNUP=true` after bootstrap; Langfuse with `AUTH_DISABLE_SIGNUP=true` and headless-init
  org `reins` / project `reins-demo` / admin user / `pk-lf`+`sk-lf` keys.

All URLs, keys and passwords land in **`.env.<prefix>.local`** (gitignored via `.env.*`), using the
same variable names as our own `.env.local` (`FLAGSMITH_*`, `REINS_*`, `LANGFUSE_*`). Nothing secret
is printed to stdout.

## Try it

```powershell
# load the generated secrets into your shell (or copy the file to .env.local)
pnpm --filter support-bot-example setup-flags     # creates the ai_support_bot multivariate flag
pnpm --filter support-bot-example simulate -- --users 20 --rps 5 --minutes 2
# open the console
start https://<prefix>-control.fly.dev
```

Then start a rollout in the console and watch the guard roll back a quality regression
automatically (see `examples/support-bot/README.md`).

## Cost per month (approximate, Fly's published prices, sjc)

| Component | Size | $/mo |
|---|---|---|
| Fly Managed Postgres (Basic) | 2× shared CPU, 1 GB, 10 GB | ~38 |
| `<prefix>-flagsmith` app + worker | 2× shared-cpu-1x/1GB (+standby) | ~14 |
| `<prefix>-control` | 1× shared-cpu-1x/512MB | ~4 |
| **Core total** | | **~56** |
| Langfuse web + worker | 2× shared-cpu-1x/2GB | ~25 |
| ClickHouse + 10 GB volume | shared-cpu-1x/2GB | ~14 |
| Valkey + 1 GB volume | shared-cpu-1x/512MB | ~4 |
| Tigris bucket | ≤ 5 GB free tier | ~0 |
| **With Langfuse total** | | **~99** |

## Tear down

```powershell
node scripts/deploy-fly.mjs --prefix acme --destroy
```

Destroys **only** the resources recorded in `.reins-deploy/acme.json` (apps, the Tigris bucket,
the Managed Postgres cluster with all databases) after a typed confirmation (`--yes` skips it).
It refuses to touch anything else by design.

## Troubleshooting

- **`app "<prefix>-flagsmith" already exists on Fly but is NOT in this deploy's state`** — the name
  is taken (by you in a deleted state, or by someone else). Pick another `--prefix`. The script
  never touches resources it didn't create.
- **Lost `.reins-deploy/<prefix>.json` but resources exist** — destroy the apps/cluster by hand in
  the Fly dashboard, or restore the state file. The script refuses to adopt resources it can't
  account for.
- **Flagsmith first health check is slow** — migrations run on first boot (release command
  `migrate`); allow a few minutes. The script polls `/health/liveness/` for up to 7.5 min.
- **A `Redis error connect ETIMEDOUT` in early Langfuse web logs** — one-shot DNS propagation on
  first boot; ioredis recovers on its own (verified, see docs/infra.md).
- **`POST /api/v1/events/` returns 404** — the environment has no warehouse connection. The script
  enables the "Flagsmith database" warehouse in both environments; check Environment Settings →
  Warehouse if you disabled it.
- **Weight updates via the Admin API fail with a uniqueness error** — each
  `multivariate_feature_state_values` item needs its existing `id` (docs/infra.md, gotcha #5).
  The control service already does this correctly.
- **Feature Health webhooks 400** — `reason` requires BOTH `text_blocks` and `url_blocks`
  (empty arrays OK). Again, the control service handles this.
- **Postgres JIT timeouts on experiment queries** — handled for you: the Flagsmith `DATABASE_URL`
  carries `options=-c jit=off` per connection (Fly MPG forbids `ALTER DATABASE`; docs/infra.md).
- **Deploying the control service fails during build** — it builds on Fly's remote builder
  (`--remote-only`); no local Docker needed. Re-run; builds are cached.
- **Logs**: `fly logs -a <prefix>-flagsmith`, `-a <prefix>-control`, `-a <prefix>-langfuse-worker`.
