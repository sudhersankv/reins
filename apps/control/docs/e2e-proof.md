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
untouched); Development was already correct.
