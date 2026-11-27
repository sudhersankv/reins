# reins-control JSON API

Base URL: `https://reins-control.fly.dev` (or `http://localhost:8080` in dev).
All responses are JSON. Errors look like `{"error": "<code>", "message": "<detail>"}`.

## Auth

| Surface | Header |
|---|---|
| `POST /v1/runs` (collector) | `Authorization: Bearer <REINS_COLLECTOR_KEY>` |
| `/api/*` (console, full access) | `Authorization: Bearer <REINS_ADMIN_TOKEN>` |
| `/api/*` GET only (judges / demo) | `Authorization: Bearer <REINS_VIEWER_TOKEN>` |
| every **mutating** `/api` call additionally | `X-Reins-Actor: <human name>` → recorded in the audit trail (D4). Missing → `403 {"error":"actor_required"}`. |

No token → `401`. No actor on a mutating call → `403`. A mutating call with the viewer
token → `403 {"error":"read_only"}` regardless of `X-Reins-Actor`. Both tokens are compared
timing-safely.

### `GET /api/whoami`
Reports the caller's role so the console can render read-only mode:
```json
{ "role": "admin" }
```
(`"admin"` or `"viewer"`.)

## Conventions

- `env` is the Flagsmith environment **name** (`Development`, `Production`); case-insensitive.
- `feature` is the Flagsmith feature name, e.g. `ai_support_bot`.
- Weights are integer percentages; the control takes the unallocated remainder.
- Rollout states: `draft, canary, ramp, full, done, paused, rolled_back`.

---

## Ops

### `GET /healthz`
No auth. → `{"ok": true, "service": "reins-control"}`

### `GET /`
Static console (`web/dist`); placeholder until WS6 ships the UI.

---

## Collector

### `POST /v1/runs`
Batch ingest from the SDK (`reins/wire` `RunsBatchPayload`). Limit 2 MiB / 5 000 runs → `413`
(enforced while streaming — the connection is rejected as soon as the counter exceeds 2 MiB).
Records are validated individually; invalid ones are rejected, valid ones stored (idempotent
on `id`). Per-record rejection rules: schema (incl. UUID `id`), `environment` must match a
configured environment name (case-insensitive), `ts` within [now − 24h, now + 5m].

Request:
```json
{ "runs": [ { "id": "uuid", "config_key": "support_bot", "feature": "ai_support_bot",
  "variant": "control", "environment": "Development", "identity_hash": "sha256hex",
  "session_id": null, "latency_ms": 412.3, "input_tokens": 812, "output_tokens": 140,
  "cost_usd": 0.0004, "error": false, "score": 0.86, "ts": "2026-11-27T12:00:00.000Z" } ] }
```
Response: `{"accepted": 1, "rejected": 0, "reasons": {"invalid": 0, "unknown_environment": 0, "ts_out_of_window": 0}}`
(`reasons` lists only the rejection reasons that occurred.)

---

## Console API

### `GET /api/environments`
```json
{ "environments": [ { "name": "Development", "key": "<env client key>" } ] }
```

### `GET /api/configs?env=Development`
All `ai_` features with variants, weights, health and the active rollout (if any).
```json
{ "environment": "Development",
  "configs": [ {
    "id": 5, "name": "ai_guard_demo", "enabled": true,
    "health": "unhealthy",
    "variants": [
      { "key": "control", "optionId": null, "weight": 95,
        "value": { "ok": true, "value": { "reins": 1, "variant": "control", "model": "…", "prompt": "guard_demo@1" } },
        "rawValue": "{\"reins\":1,…}" },
      { "key": "candidate", "optionId": 4, "weight": 5, "value": { "ok": true, "value": { "…": "…" } }, "rawValue": "…" }
    ],
    "rollout": { "id": "…", "state": "rolled_back", "candidateKey": "candidate", "currentWeight": 0, "…": "…" },
    "rolloutActive": false
  } ] }
```
`health` is `"unhealthy"` when the feature carries Flagsmith's `unhealthy` tag (set by the
guard's Feature Health events). `value.ok` is `false` with `value.error` when the flag value
is not a valid AIConfigValue. `rollout` is the LATEST non-`done` rollout — a rolled-back
incident stays visible until a human resolves it; `rolloutActive` is true only for
`canary|ramp|full|paused` (candidate has live traffic).

### `GET /api/configs/:feature?env=Development&window=60`
Config detail. `window` in minutes (default 60, max 1440).
```json
{ "feature": { "id": 5, "name": "ai_guard_demo", "enabled": true },
  "environment": "Development", "windowMinutes": 60,
  "variants": [ { "key": "control", "weight": 95, "…": "…",
      "stats": { "runs": 120, "scoredRuns": 120, "meanScore": 0.88, "errorRate": 0.0,
                 "p95LatencyMs": 430, "meanCostUsd": 0.0004 } } ],
  "stats": { "control": { "…": "…" }, "candidate": { "…": "…" } },
  "timeseries": [ { "bucket": "2026-11-27T12:00:00.000Z", "variant": "control", "runs": 10,
                    "meanScore": 0.88, "errorRate": 0, "p95LatencyMs": 430, "meanCostUsd": 0.0004 } ],
  "evaluation": { "verdict": "breach", "reasons": [ "…" ], "evaluatedAt": "2026-11-27T23:30:00.000Z" },
  "warnings": [ "runs found with variant label \"baseline\" — expected \"control\" (SPEC §3) or the candidate key; these runs are counted in the control arm" ],
  "rollout": { "…": "…" },
  "rolloutActive": false,
  "audit": [ { "id": 12, "rolloutId": "…", "feature": "ai_guard_demo", "environment": "Development",
               "ts": "…", "actor": "sudhi", "action": "approve", "details": { "…": "…" } } ] }
```
`rollout` is the LATEST rollout that is not `done` — including `rolled_back`, so an incident
stays visible until resolved. `rolloutActive` is true only for `canary|ramp|full|paused`.
`evaluation` is the guardrail verdict for that rollout's candidate (control arm = ALL runs in
the window not on the candidate key), computed even after a rollback so the breach verdict
and its numbers remain on the incident; `evaluatedAt` is the computation time. `null` when no
visible rollout exists. `warnings` flags variant labels that are neither `"control"` nor the
active candidate (those runs still count as control-arm traffic). `audit` holds the last 50
entries for this feature+env.

### `POST /api/configs/:feature/rollouts`  → `201`
Create a draft rollout (mode `rollout`). `409` when the feature+env already has an active one,
and `409 {"error":"resolve_required","rolloutId":"…"}` when the latest rollout is
`rolled_back` — the incident must be resolved by a human before a new rollout starts (it
stays visible until then).
```json
{ "env": "Development", "candidateKey": "candidate",
  "steps": [5, 25, 50, 100],                       // optional
  "windowMinutes": 10,                             // optional
  "thresholds": { "qualityDrop": 0.1, "minRuns": 30, "minScoredRuns": 30,
                  "errorRateIncrease": 0.05, "latencyMultiplier": 1.5, "costMultiplier": 1.3 } }
```
→ `{"rollout": { … }}`

### `POST /api/configs/:feature/experiments`  → `201`
Experiment mode (SPEC §5.4): ensures the metric `<feature>__quality` (Mean, higher-is-better),
creates + starts a Flagsmith experiment at the given split, and records a rollout in state
`full` (fixed split live). The experiment rollout body lists ALL multivariate options
(candidate at `split`, others 0) and the env's real control value. Guard breaches complete
the experiment with `control`. Same `409 resolve_required` rule as rollout creation.
```json
{ "env": "Development", "candidateKey": "candidate", "split": 50, "windowMinutes": 10 }
```
→ `{"rollout": { "mode": "experiment", "state": "full", "experimentId": 123, "…": "…" }, "experimentId": 123}`

### `GET /api/rollouts/:id`
```json
{ "rollout": { "id": "…", "feature": "ai_guard_demo", "environment": "Development",
    "candidateKey": "candidate", "mode": "rollout", "experimentId": null,
    "state": "canary", "stepIndex": 0, "steps": [5, 25, 50, 100], "currentWeight": 5,
    "thresholds": { "…": "…" }, "windowMinutes": 10,
    "pendingAction": null, "lastError": null,
    "createdBy": "sudhi", "createdAt": "…", "updatedAt": "…" },
  "audit": [ "…" ] }
```
`pendingAction` (`set_weight|rollback|finalize|resolve`) means side effects are being retried
(crash-safe); `lastError` shows the last failure.

### `GET /api/rollouts/:id/experiment-results`
Experiment-mode rollouts only. Proxies Flagsmith:
```json
{ "experimentId": 123, "status": "running", "results": { "…": "…" }, "exposures": { "control": 60, "candidate": 40 } }
```

### Rollout actions — `POST /api/rollouts/:id/<action>`
All need `X-Reins-Actor`. `409 {"error": "…", "code": "…"}` on illegal transitions (D4 and
state rules), on `state_changed` (lost a concurrent update race — reload and retry) and on
`rollback_pending` (a rollback is still being applied; resolve/approve once it has finished).

| Action | From → To | Side effect |
|---|---|---|
| `start` | draft → canary (or `full` for single-step) | candidate weight → steps[0] |
| `approve` | canary/ramp → ramp/full | candidate weight → next step |
| `pause` | canary/ramp/full → paused | rollout mode: none; experiment mode: Flagsmith pause |
| `resume` | paused → previous state | rollout mode: none; experiment mode: Flagsmith start |
| `rollback` | active/paused → rolled_back | weight → 0 **or** experiment complete(`control`); Feature Health `unhealthy` |
| `finalize` | full → done | rollout mode: candidate value becomes the control value (`"variant":"control"`), weight → 0; experiment mode: complete(`variant`, option) |
| `resolve` | rolled_back → done | Feature Health `healthy` |
| `cancel` | draft → done | none (abandons a draft so it can't block the feature forever) |

Response: `{"rollout": { … }}` (fresh state).

---

## Status codes

`400` invalid body/params · `401` missing/wrong token · `403` missing `X-Reins-Actor` ·
`404` unknown feature/rollout · `409` illegal transition or a rollout already active ·
`413` batch too large · `502` Flagsmith Admin API error (details in `message`).
