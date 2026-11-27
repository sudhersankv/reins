# Capture tooling (WS13)

Screenshot and video capture for the README and demo video, driven against the **live**
services with Playwright (`playwright-core` + the locally installed Microsoft Edge — no
browser download). Not part of the pnpm workspace.

## Setup (once)

```powershell
cd scripts/capture
npm install          # installs playwright-core only
```

Requires repo-root `.env.local` with (names only, never printed):

| Script | Keys |
|---|---|
| `screenshots.mjs` | `REINS_VIEWER_TOKEN` |
| `hero.mjs` | `REINS_ADMIN_TOKEN`, `REINS_COLLECTOR_KEY`, `FLAGSMITH_ADMIN_API_KEY`, `FLAGSMITH_PROJECT_ID`, `FLAGSMITH_ENV_DEV_CLIENT_KEY`, `FLAGSMITH_ENV_DEV_SERVER_KEY`, `FLAGSMITH_ADMIN_EMAIL`, `FLAGSMITH_ADMIN_PASSWORD` |

## `node screenshots.mjs` (~20 s)

Logs into https://reins-control.fly.dev through the Connect screen with the **viewer** token
(actor `judge`), dark theme, 1280×720 @ deviceScaleFactor 2:

- `docs/assets/console-list.png` — configs list (read-only badge visible)
- `docs/assets/console-rollback.png` — `ai_guard_demo` detail, rolled back, real data
- `docs/assets/console-rollback-light.png` — same, light theme

Note: the detail window is widened to 1440 min via Playwright route interception (the demo's
runs are older than the default 60-min window); the console code is untouched and the page
honestly reads "last 1440 min".

## `node hero.mjs` (~4–8 min)

Records the full guardrail-rollback story live, end to end:

1. Recovers any leftover `ai_hero_demo` rollout (rollback/resolve ladder) and resets the
   candidate weight to 0 (`ensure-hero-feature.mjs`, Development only, idempotent).
2. Opens the console (admin token, actor `demo`) on the `ai_hero_demo` detail page,
   recording 1280×720 video.
3. Creates + starts a rollout (steps 5/25/50/100, window 5 min, minRuns 30).
4. Spawns `traffic.mjs` — ~6 rps across ~400 identities through the real `reins` SDK
   (candidate cheaper ×0.25 and faster ×0.6 but quality ~0.45 vs ~0.9, zero errors).
5. Records until the audit trail shows the automatic rollback (12-min timeout), holds 10 s.
6. Saves `docs/assets/hero-raw.webm` + `docs/assets/hero-events.json` (timestamps of start,
   first candidate runs, breach, rollback — for cutting/speeding the middle).
7. Screenshots the Flagsmith dashboard — the feature's **Health tab** showing
   "Unhealthy Events" with the guardrail reason (Feature Health surfaces there, not as a
   list chip) → `docs/assets/flagsmith-unhealthy.png`.

Expected timings: candidate needs 30 runs at 5% of 6 rps (~100 s) plus Flagsmith SDK
env-doc polling (≤ 60 s) and the guard's 30 s tick — breach typically lands 2–4 min after
start. Re-runnable: each run returns `ai_hero_demo` to a clean slate first.

## Utility scripts

- `node traffic.mjs [--rps 6] [--users 400] [--minutes 15] [--seed 42]` — standalone traffic.
- `node ensure-hero-feature.mjs` — create/verify `ai_hero_demo` (no weight reset from CLI).
