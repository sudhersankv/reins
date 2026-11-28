# WS5 e2e proof — the guard loop trips on live Flagsmith (2026-11-27)

All against the **live self-hosted Flagsmith** (`reins-flagsmith.fly.dev`), **Development**
environment only, with the deployed `reins-control` (`https://reins-control.fly.dev`).
No secrets below. `ai_guard_demo` is left in place, rolled back.

## 0. Setup

```powershell
npx tsx scripts/setup-guard-demo.ts
# created feature ai_guard_demo (id 5); mv option candidate (id 4, weight 0)
# control value: {"reins":1,"variant":"control","model":"demo/control-good","prompt":"guard_demo@1","params":{"temperature":0}}
```

Synthetic traffic (real `reins` SDK, fake LLM; candidate score ~0.45, control ~0.88,
latency/cost similar, no errors, random identity per run, ~5 rps):

```powershell
npx tsx scripts/synthetic-traffic.ts --rps 5 --minutes 12
```

## 1. Create the rollout → draft

```powershell
POST /api/configs/ai_guard_demo/rollouts   {"env":"Development","candidateKey":"candidate"}
```
```json
{"rollout":{"id":"3f362f89-671a-40f6-9145-9dc5e22105b2","state":"draft","steps":[5,25,50,100],
"thresholds":{"qualityDrop":0.1,"minRuns":30,"minScoredRuns":30,"errorRateIncrease":0.05,
"latencyMultiplier":1.5,"costMultiplier":1.3},"windowMinutes":10,"createdBy":"sudhi"}}
```

## 2. D4 proof — human approval is required

```powershell
POST /api/rollouts/3f362f89…/approve        # WITHOUT X-Reins-Actor
```
```
403  {"error":"actor_required","message":"X-Reins-Actor header is required for changes (D4)"}
```

## 3. Start (human) → canary 5 %, verified in Flagsmith

```powershell
POST /api/rollouts/3f362f89…/start          # with X-Reins-Actor: sudhi
# → {"rollout":{"state":"canary","currentWeight":5, …}}           (2026-11-27T20:57:08Z)
GET  https://reins-flagsmith.fly.dev/api/v1/environments/<dev>/featurestates/?feature=5
# → {"id":13,"multivariate_feature_option":4,"percentage_allocation":5.0}
```

## 4. The guard trips — automatically

Timeline (audit trail, UTC):

| ts | actor | action | detail |
|---|---|---|---|
| 20:56:16 | sudhi | `create_rollout` | draft |
| 20:57:08 | sudhi | `start` | draft → canary |
| 20:57:09 | system | `set_weight_applied` | candidate weight 5 |
| **21:01:40** | **system** | **`breach`** | **canary → rolled_back** |
| 21:01:41 | system | `rollback_applied` | weight 0 + Feature Health |

**Time from canary start to rollback: 4 min 32 s** (the guard waited for the minimum
30 candidate runs — they accrued at ~15/min at 5 % of 5 rps — then judged within one 30 s tick).

Breach reason (only quality regressed — exactly as designed):

```
quality 0.448 vs 0.881, threshold −0.10
```

The audit entry carries the full numbers: control `{runs: 612, meanScore: 0.8807, errorRate: 0,
p95: 440, cost: $0.0004}` vs candidate `{runs: 30, meanScore: 0.4481, errorRate: 0, p95: 437,
cost: $0.0004}` — error rate, latency and cost were all within thresholds.

## 5. Verification in Flagsmith

```powershell
GET …/environments/<dev>/featurestates/?feature=5
# candidate weight back to 0:
# {"id":13,"multivariate_feature_option":4,"percentage_allocation":0.0}

GET …/projects/1/features/5/
# "tags": [1]        ← the `unhealthy` system tag, attached by the Feature Health event

GET …/projects/1/feature-health/events/
# {"id":4,"created_at":"2026-11-27T21:01:41.878Z","feature":5,"provider_name":"Webhook",
#  "type":"UNHEALTHY","reason":{"text_blocks":[{"text":"quality 0.448 vs 0.881,
#   threshold -0.10","title":"guardrail: quality"}],"url_blocks":[]}}
```

## 6. Traffic log — candidate starves, control keeps serving

```
…650 runs (29 candidate)
…700 runs (30 candidate)
…750 runs (30 candidate)   ← candidate count frozen after the rollback (weight 0)
…800 runs (30 candidate)   ← control still being served at ~5 rps
```

## 7. State left behind

- Rollout `3f362f89-671a-40f6-9145-9dc5e22105b2`: **rolled_back**, pendingAction null.
- Feature `ai_guard_demo`: enabled, candidate weight 0, tagged `unhealthy` (dashboard evidence).
- `ai_support_bot` and `ai_probe` untouched.

## 8. Addendum — hardening redeploy (2026-11-27, ~22:10 UTC)

After the adversarial review, the service was redeployed with behaviour changes that would
alter a repeat of this proof:

- **Control arm** is now every run in the window NOT on the candidate key (a mislabelled
  `"baseline"` still counts as baseline traffic). For this proof (only `control`/`candidate`
  labels) the numbers are unchanged.
- **Collector**: runs with a non-UUID `id`, an unknown environment, or `ts` outside
  [now − 24h, now + 5m] are rejected per record (`reasons` in the response).
- **Rollout writes are optimistic** (`version` column): a concurrent human action loses with
  `409 state_changed`; a pending rollback blocks further actions with `409 rollback_pending`.

Verified after redeploy: `/healthz` ok; rollout `3f362f89…` still **rolled_back** with
`pendingAction: null`; guard loop running with the advisory lock held; console (WS6 build)
served at `/`. Migration `002_version.sql` applied. Separately, `ai_support_bot`'s Production
control value was fixed from `"variant":"baseline"` to `"variant":"control"` (weights
untouched); Development was already correct. Its project-level `initial_value` was fixed
afterwards (Admin API ignores `initial_value` on PATCH/PUT — fixed via the documented Django
shell; verified `"variant":"control"` by Admin API GET).

## 9. Experiment mode — full lifecycle live (2026-11-27, 23:21–23:24 UTC)

After fixing two creation bugs found by the WS12 rehearsal (docs/experiment.md):

- **Bug 1**: the experiment rollout listed only the candidate → Flagsmith 400 "Must include
  all feature's variants" on features with >2 options. Now ALL options are listed: candidate
  at `split`, every other at 0.
- **Bug 2**: `feature_state_value` was the literal string `"control"`; now it's the env's
  REAL control value JSON (control-arm traffic serves parseable config).

Lifecycle on `ai_support_bot` (Development), all through the control API:

| Step | Call | Control response | Flagsmith-side verification |
|---|---|---|---|
| create+start | `POST /api/configs/ai_support_bot/experiments {"env":"Development","candidateKey":"concise","split":50}` | `201`, rollout `eace4b8c…` **full**, `experimentId: 6` | experiment 6 `running`; 20 identity evals: **control (support_bot@1) 11, concise (support_bot@3) 9** — both arms serve, control arm carries the real JSON |
| pause | `POST /api/rollouts/eace4b8c…/pause` | `paused` | experiment `paused` |
| resume | `POST …/resume` | `full` | experiment `running` |
| rollback | `POST …/rollback` | `rolled_back` | experiment `completed`, `rollout_decision: control`; feature tagged `unhealthy` (tags [1,2]) |
| resolve | `POST …/resolve` | `done` | `unhealthy` tag removed (tags [2]); HEALTHY event id 7 |

Audit: `start → pause → pause_experiment_applied → resume → resume_experiment_applied →
manual_rollback → rollback_applied → resolve → resolve_applied`.
Left clean: env weights all options 0 % (control 100 %), experiment completed, feature healthy.

## 10. Incident stays visible after rollback (2026-11-27, 23:30 UTC)

`GET /api/configs/:feature` and the list now return the LATEST non-`done` rollout (so a
rolled-back incident can't vanish) as `rollout`, plus `rolloutActive` (true only for
canary/ramp/full/paused); `evaluation` is computed for the incident's candidate even after
rollback, with `evaluatedAt`. Creating a new rollout while the latest is rolled back →
`409 resolve_required`.

Verified live on `ai_hero_demo` (rolled back by its own guard trip; **left rolled back**):

```
GET /api/configs/ai_hero_demo?env=Development
→ rollout.state "rolled_back" (3e329991-44ec-4594-98ed-93c201d45be7), rolloutActive false
→ evaluation {"verdict":"breach","reasons":[{"rule":"quality",
   "message":"quality 0.452 vs 0.9, threshold −0.10", …}], "evaluatedAt":"2026-11-27T23:30:56Z"}
GET /api/configs?env=Development → ai_hero_demo: rollout rolled_back, rolloutActive false, health unhealthy
POST /api/configs/ai_hero_demo/rollouts → 409 {"error":"resolve_required","rolloutId":"3e329991-…"}
```

## 11. Out-of-band change detection — drift pause (2026-11-28, ~03:45–03:47 UTC)

Each guard tick, active rollout-mode rollouts (canary/ramp/full) are compared with what
Reins last applied (candidate weight, enabled, control/candidate value hashes, option set).
A mismatch pauses the rollout (system; D4-safe), audits `drift_detected` with the diff, and
optionally alerts the webhook — the human's change is NEVER reverted automatically. A human
`resume` accepts the current Flagsmith state as the new baseline (`drift_accepted`).

Live check with throwaway feature `ai_drift_demo` (Development; deleted afterwards):

| UTC | Event |
|---|---|
| 03:45:08 | `start` (sudhi) → canary 5 %; baseline captured (weight 5, enabled, value hashes, option set) |
| 03:45:1x | **Dashboard edit simulated**: candidate weight 5 → 25 via direct Flagsmith Admin API PUT |
| 03:45:19 | guard tick: `pause` (system) + `drift_detected` `{"diffs":["candidate weight 5% → 25%"]}` — **within one 30 s tick**; weight NOT reverted (stays 25) |
| 03:47:14 | `resume` (sudhi) → canary |
| 03:47:15 | `drift_accepted` `{"candidateWeight":25,"enabled":true}` — the dashboard edit accepted as the new baseline |
| after | `rollback` → rolled_back, `resolve` → done; feature `ai_drift_demo` deleted (204) |

Post-checks: `/healthz` ok; `ai_hero_demo` still **rolled_back** (untouched for screenshots).
