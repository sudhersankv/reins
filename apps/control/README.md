# reins-control

The Reins control service: one Node 22 service that

1. **collects runs** from the `reins` SDK (`POST /v1/runs`) into Postgres,
2. runs the **guard loop** — every 30 s it compares each active rollout's candidate against
   the control on quality / error rate / p95 latency / cost and **rolls back automatically**
   on breach,
3. exposes a **rollout state machine** where every exposure increase needs a human approval
   (D4), recorded in an audit trail,
4. **drives Flagsmith** via its Admin API (weights, Feature Health, experiments), and
5. serves the JSON API the console (WS6) is built against — see `docs/control-api.md`.

## Guard rules (SPEC §5.3, `src/guardrails.ts`, pure)

For each active rollout, over its sliding window (default 10 min, min 30 runs per variant):

| Guardrail | Default breach rule |
|---|---|
| quality | candidate mean score < control mean − 0.10 (judged on scored runs only, min 30 scored) |
| error rate | candidate error rate > control + 5 pts |
| p95 latency | candidate p95 > control p95 × 1.5 |
| cost | candidate mean cost > control mean × 1.3 (only when both report cost) |

All thresholds are configurable per rollout. On breach the guard:

- **rollout mode**: sets the candidate's env-default weight to 0 (`PUT featurestates`, with
  every mv-value `id` — infra.md gotcha #5)
- **experiment mode**: completes the Flagsmith experiment with `rollout_decision: "control"`
  (env weights do not affect experiment traffic — SPEC §5.4)
- posts a Feature Health `unhealthy` event (reason carries the exact numbers; both
  `text_blocks` and `url_blocks` — gotcha #4)
- writes an audit entry with those numbers, and optionally POSTs `REINS_ALERT_WEBHOOK_URL`.

Side effects are crash-safe: the state transition is persisted with a `pending_action` before
any Flagsmith call; failures are retried every tick until they succeed (one
`side_effect_failed` audit per distinct error per 10 min, counter in `lastError`).

The control arm is **every run in the window not on the candidate key** (so a mislabelled
`"baseline"` still counts as baseline traffic, and the config detail endpoint warns about it).

Safety properties (adversarial-review hardening):

- **Optimistic concurrency (H1)**: every rollout update is `UPDATE … WHERE id AND version`; a
  human action concurrent with a breach loses with `409 state_changed` — the breach always wins.
- **A pending, unapplied rollback blocks all further actions** (H2, `409 rollback_pending`).
- **A perpetually failing non-rollback side effect never disables the guard** (H3): evaluation
  continues each tick and a breach supersedes the pending action.
- **Advisory lock with reconnect (L4)**: if the lock connection dies the loop stops ticking
  and re-acquires with backoff; it never ticks without the lock.
- **Drift detection**: each tick, active rollout-mode rollouts are compared with what Reins
  last applied (candidate weight, enabled, control/candidate value hashes, option set). An
  out-of-band change (dashboard edit) pauses the rollout (system, D4-safe) and audits
  `drift_detected` with the diff — Reins never reverts the human's change. A human `resume`
  accepts the current Flagsmith state as the new baseline (`drift_accepted`). Experiment
  mode is skipped; Flagsmith read failures never produce a drift verdict.

## Rollout state machine (`src/rollout-machine.ts`, pure)

```
draft ─start─▶ canary ─approve─▶ ramp ─approve─▶ full ─finalize─▶ done
canary/ramp/full/paused ─breach | manual_rollback─▶ rolled_back ─resolve─▶ done
canary/ramp/full ─pause─▶ paused ─resume─▶ (previous state)
```

- Steps default to `[5, 25, 50, 100]` (weights in %); a single-step plan goes straight to `full`.
- **D4**: `start`/`approve`/`finalize`/`resume` are human-only; `breach`/`pause`/
  `manual_rollback` may also be triggered by the system. Illegal transitions return typed errors.
- `finalize` promotes the candidate's value to the env control value with `"variant":"control"`
  and sets the candidate weight to 0. The option is **kept** (deleting it would orphan
  experiment attribution and collected runs).
- `resolve` (human) marks an incident resolved → Feature Health `healthy`, state `done`.
- `cancel` (human, D4-neutral) abandons a `draft` → `done`, so a draft can't block a feature.
- Experiment mode: `pause`/`resume` drive the Flagsmith experiment (pause/start); env weights
  are never touched (SPEC §5.4).

## Layout

```
src/
  guardrails.ts       pure guardrail evaluation (exhaustively unit-tested)
  rollout-machine.ts  pure state machine + side-effect intents
  flagsmith-admin.ts  Admin API client (verified calls only; never logs the key)
  store.ts            repository: Postgres impl + in-memory impl (tests)
  guard-loop.ts       30 s loop: evaluate → transition → settle pending side effects
  server.ts           Hono app: collector, console API, static web/dist
  config.ts           zod-validated env config
  index.ts            production entrypoint (migrations → loop → HTTP)
  dev.ts              dev launcher (maps repo-root .env.local)
migrations/           idempotent SQL (runs, rollouts, audit)
scripts/              setup-guard-demo.ts, synthetic-traffic.ts (e2e proof)
web/dist/             console placeholder (WS6 builds the real UI)
```

## Environment variables

| Var | What |
|---|---|
| `DATABASE_URL` | Postgres connection (the `reins` DB on Fly MPG; direct endpoint) |
| `FLAGSMITH_API_URL` | e.g. `https://reins-flagsmith.fly.dev/api/v1/` |
| `FLAGSMITH_ADMIN_API_KEY` | org master API key (sent as `Api-Key`, never logged) |
| `FLAGSMITH_PROJECT_ID` | numeric project id |
| `REINS_ENVIRONMENTS` | `Development=<env client key>,Production=<env client key>` |
| `REINS_ADMIN_TOKEN` | Bearer token for `/api/*` (full access) |
| `REINS_VIEWER_TOKEN` | Optional read-only token (judges): all GET `/api`, mutations → `403 read_only` |
| `REINS_COLLECTOR_KEY` | Bearer token for `POST /v1/runs` |
| `REINS_GUARD_INTERVAL_MS` | guard loop interval, default 30000 |
| `REINS_ALERT_WEBHOOK_URL` | optional breach alert target |
| `PORT` | default 8080 |

## Run locally

```powershell
# Postgres: the direct MPG endpoint only resolves inside Fly, so tunnel it:
fly mpg proxy 1zvn90kwv8x0kpew -p 16380

pnpm --filter reins-control dev -- --proxy 16380
# or set the env yourself and: pnpm --filter reins-control dev
```

`src/dev.ts` maps the repo-root `.env.local` (names in `docs/infra.md`) into the vars above.
It never prints values.

## Test / typecheck

```powershell
pnpm --filter reins-control test        # vitest (Postgres suite needs TEST_DATABASE_URL)
pnpm --filter reins-control typecheck
cd apps/control/web && npm test         # console tests
```

## Deploy (Fly only — never local Docker)

```powershell
fly deploy . -c deploy/control/fly.toml --remote-only
fly scale count 1 -a reins-control --yes   # exactly one machine runs the guard loop
```

The Dockerfile is workspace-aware (builds `packages/sdk` too); the build context is the repo
root. Exactly one machine runs at all times; a Postgres advisory lock additionally guarantees
only one instance runs the guard loop even if scaled up. Secrets are Fly secrets (see
`deploy/control/fly.toml` header).

## e2e proof

`docs/e2e-proof.md` (in this directory) shows the live guard-loop trip: canary 5 % →
candidate quality 0.45 vs control 0.88 → automatic rollback in ~3 minutes, Feature Health
`unhealthy`, audit trail — all against the live self-hosted Flagsmith.
