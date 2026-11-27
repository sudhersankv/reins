# Reins infrastructure (WS1)

Self-hosted open-source Flagsmith on Fly.io, provisioned 2026-11-27. All secrets live in
`.env.local` (gitignored) and Fly secrets — never in this file.

## Architecture

```
                        https
Browser/CLI/SDKs ───────────────► reins-flagsmith.fly.dev  (Fly app, sjc)
                                   ├─ process "app"    (serve, 2 machines, shared-cpu-1x/1GB)
                                   │     - Django API /api/v1/*, dashboard /, /health/liveness/
                                   │     - events ingestion POST /api/v1/events/
                                   ├─ process "worker" (run-task-processor, 1 machine + standby)
                                   │     - experiment exposures/results computation, webhooks, tags
                                   └─ release_command "migrate" (runs Django migrations on deploy)
                                                   │  TLS, sslmode=require
                                                   ▼
                              Fly Managed Postgres "reins-pg" (sjc, Basic plan,
                              PG 16.16, 2 shared CPU / 1 GB, 10 GB vol, ~$38/mo)
                                   ├─ database "flagsmith" → Django tables incl.
                                   │     experimentation_sdkexperimentationevent (the
                                   │     "Flagsmith database" warehouse for both environments)
                                   └─ database "reins"     → control service (WS3)
```

- App URL: **https://reins-flagsmith.fly.dev** (dashboard + API in the unified image)
- API: `https://reins-flagsmith.fly.dev/api/v1/` · Events: `https://reins-flagsmith.fly.dev/api/` (SDKs append `v1/events`)
- Org slug: `personal` (display name sudhersan-srinivasan-kunnavakkam-vinchimoor)
- MPG cluster id `1zvn90kwv8x0kpew`; endpoints `direct.<id>.flympg.net` (used everywhere) and
  `pgbouncer.<id>.flympg.net` (not used: transaction-mode pooling breaks Django sessions/migrations).
  Endpoints resolve only inside Fly (or via `fly mpg proxy`).

## Deployed artefacts

| Thing | Value |
|---|---|
| Fly app | `reins-flagsmith` (region sjc) |
| Image | `flagsmith/flagsmith:2.295.2` (pinned, Docker Hub; `latest` pointed to the same digest on 2026-11-27) |
| Config | `deploy/flagsmith/fly.toml` |
| VMs | `shared-cpu-1x`, 1 GB; 2× app (min_machines_running=1 + HA) + 1× worker (+1 standby) |
| DBs | `flagsmith`, `reins` on `reins-pg`; users `flagsmith`, `reins` (schema_admin) |
| Flagsmith org/project/envs | org `Reins` (id 1), project `Reins Demo` (id 1), envs `Development` (id 1), `Production` (id 2) |
| Warehouse | "Flagsmith database" connection enabled via API in **both** envs, status `connected` |
| Secrets (Fly) | `DATABASE_URL`, `DJANGO_SECRET_KEY`, `WAREHOUSE_CREDENTIALS_SECRET`, `PREVENT_SIGNUP=true` |

Key env in `fly.toml`: `ENVIRONMENT=production`, `DJANGO_ALLOWED_HOSTS=*`,
`FLAGSMITH_DOMAIN=reins-flagsmith.fly.dev`, `DJANGO_CSRF_TRUSTED_ORIGINS=https://reins-flagsmith.fly.dev`,
`USE_POSTGRES_FOR_ANALYTICS=true`, `TASK_RUN_METHOD=TASK_PROCESSOR`, `PROMETHEUS_ENABLED=true`,
`EXPERIMENTATION_ENABLED=true`, `API_URL=/api/v1/`.

## Operations

```powershell
# redeploy (image-only, remote builder; safe to re-run)
fly deploy -c deploy/flagsmith/fly.toml

# logs
fly logs -a reins-flagsmith                 # live tail
fly logs -a reins-flagsmith --no-tail       # recent history

# rotate a secret (triggers rolling restart)
fly secrets set -c deploy/flagsmith/fly.toml DJANGO_SECRET_KEY=<new>

# run Django commands (works on any machine; app dir /app)
fly ssh console -a reins-flagsmith -C "python manage.py shell -c \"...\""

# local Postgres access (psql not required; Node script over the tunnel)
fly mpg proxy 1zvn90kwv8x0kpew -p 16380     # then postgres://<user>:<pass>@127.0.0.1:16380/<db> WITHOUT ssl
```

`fly mpg proxy` terminates TLS itself — local clients must connect **without** `ssl` through the tunnel.

## Gotchas discovered (all verified on the live instance)

1. **MPG blocks `ALTER DATABASE` and `ALTER ROLE`.** Databases are owned by `postgres` (no manageable
   superuser); managed roles can't be modified ("MPG system roles cannot be modified", "permission denied
   to alter role"). The jit=off fix for Flagsmith issue #9132 is therefore applied per-connection:
   `DATABASE_URL=postgres://...?sslmode=require&options=-c%20jit%3Doff`. dj_database_url passes query
   params into `OPTIONS`, so libpq gets `options=-c jit=off` on every connection. Verified: experiment
   exposures/results queries run in ~1s.
2. **`PATCH` on `/api/v1/projects/{p}/features/{f}/mv-options/{id}/` 500s** (`KeyError: 'feature'`, upstream
   bug in 2.295.2). Use `PUT` with the full body `{type, feature, string_value, default_percentage_allocation, key}`.
3. **MV option `key` is read-only at feature-creation time.** Setting keys in the
   `POST /projects/{p}/features/` body is silently ignored (options come back `key: null`). Set keys with the
   mv-options endpoint afterwards (see #2). `key: "control"` is reserved → 400 `"control" is a reserved variant key`.
4. **Feature Health webhook `reason` needs BOTH arrays.** Payload `{"feature","environment","status","reason"}`
   is rejected (400, pydantic `reason.url_blocks: Field required`) unless `reason` has both `text_blocks` and
   `url_blocks` (empty arrays are fine). Webhook URL is unauthenticated — the signed path is the secret; it lives
   only in the provider API response and the dashboard, treat it as sensitive.
5. **Featurestate PUT requires mv-value ids.** Updating weights with
   `PUT /environments/{key}/featurestates/{id}/` fails with a uniqueness 400 unless each
   `multivariate_feature_state_values` item includes its existing `id`.
6. **CLI `--api-url`/`--sdk-api-url` take the bare host** (`https://reins-flagsmith.fly.dev`); the CLI appends
   `/api/v1/` itself. Passing `.../api/v1` double-appends → 405.
7. **`flagsmith` npm package names**: `@flagsmith/cli` on npm is the LEGACY CLI. The current one (v2, Go) installs
   via `irm https://raw.githubusercontent.com/Flagsmith/flagsmith-cli/main/install.ps1 | iex` → `~/.local/bin`.
8. **Signup API shape**: register `POST /api/v1/auth/users/` {email,password,first_name,last_name};
   login `POST /api/v1/auth/login/` → `{"key": "<token>"}` (NOT djoser's `/auth/token/login/`, which 405s).
   `PREVENT_SIGNUP=true` is set after bootstrap; it makes signup return 401 while logins still work.
9. **Events endpoint requires the warehouse.** `POST /api/v1/events/` returns 404 until the environment has a
   "Flagsmith database" warehouse connection (Q6). Batch body limit 2 MiB; event timestamp window −10d/+24h.
10. **Fly `secrets set` does a rolling restart of all machines** — brief API blips on our side interrupted one
    run; machines still converged (check `fly status` after).

## Bootstrap record

- Admin superuser `admin@reins.dev` (signup API → promoted `is_superuser/is_staff` via
  `fly ssh console` + Django shell). Django admin at `/admin/`.
- Org/project/envs/server keys/master API key created via Admin API (see `.env.local`).
- `ai_probe` multivariate feature (Development) used for verification, left in place; its probe experiments
  were completed and it is currently tagged **unhealthy** from a Feature Health webhook event (dashboard evidence).

## SPEC §9 answers (all verified experimentally on the live instance)

### Q1 — Is the control value a labelled variation? What key?

**Yes — the control value is the reserved variant key `control`.** Evidence:

- `CONTROL_VARIANT_KEY = "control"` (`api/experimentation/constants.py`): SRM shares and metric inference
  attribute control traffic under key `control` (`_expected_variant_shares`, `_metric_inference`).
- Creating an MV option with `key: "control"` is rejected: `400 {"key": ["\"control\" is a reserved variant key."]}`.
- SDK surface confirms it: after completing the probe experiment with decision `control`,
  `flagsmith evaluate --identity user_probe_42` returns `"variant": "control"` for `ai_probe`, and
  `GET /api/v1/identities/?identifier=...` reports `"variant": "control"` when the control value is served.
- Exposures/results payloads key buckets by variant key (`{"baseline": 2, "candidate": 1}` in our probe).

**SPEC impact:** SPEC §3 must set `"variant": "control"` (not `"baseline"`) in the control value.
`baseline` should only be an MV option key.

### Q2 — While an experiment runs, can the Admin API change weights? Can it be stopped via API?

- **Stop/pause/complete: yes.** `POST /api/v1/environments/{env_key}/experiments/{id}/pause/` → `paused`;
  `POST .../complete/` with `{"rollout_decision": "control" | "disable" | "variant", "rollout_variant": <option_id>?}`
  → `completed`. Both 200 on the live instance. A running experiment can also be resumed via `POST .../start/`.
- **Changing the experiment split: yes** — `PATCH /api/v1/environments/{env_key}/experiments/{id}/rollout/`
  (body: `enabled`, `rollout_percentage`, `feature_state_value{type:"string",value}`,
  `multivariate_feature_state_values[{multivariate_feature_option, percentage_allocation}]`, optional `audience`)
  returned 200 while RUNNING and changed live serving (50/50 → 25/75 in our probe).
- **Changing the environment-default weights: also allowed (not locked!)** — the classic
  `PUT /environments/{env_key}/featurestates/{id}/` returned 200 while the experiment was RUNNING. In 2.295.2
  the old "flag is locked during an experiment" behaviour does **not** apply: the experiment lives in a hidden
  system segment override (created by the rollout; not shown in the featurestates list), and the environment
  default is zeroed to control at rollout creation. Editing the default mid-experiment is permitted but has no
  effect on experiment traffic. This **contradicts SPEC §5.4 and the landscape note** — the guard loop does not
  need to stop the experiment before rolling back env-default weights, but it SHOULD stop it anyway for clarity.
- Complete with `rollout_decision:"variant", rollout_variant:<id>` sets the winner to 100 % and others to 0
  (verified). Complete with `"control"` zeroes all option weights (verified).

### Q3 — Feature Health on open-source self-hosted?

**Yes, fully working (beta).**

- Create provider: `POST /api/v1/projects/{project_id}/feature-health/providers/` `{"name": "Webhook"}` →
  201 `{name, project, webhook_url}` (also `"Grafana"`).
- Post event: `POST {webhook_url}` (`/api/v1/feature-health/<signed-path>`, unauthenticated — path is the secret)
  with `{"feature": "ai_probe", "environment": "Development", "status": "unhealthy"|"healthy",
  "reason": {"text_blocks": [{"text","title"?}], "url_blocks": []}}` → 200.
  Gotcha: `reason` requires BOTH `text_blocks` and `url_blocks` (see gotcha #4).
- Read back: `GET /api/v1/projects/{project_id}/feature-health/events/` lists latest events per
  feature/environment/provider; `POST .../feature-health/events/{id}/dismiss/` dismisses (admin auth).
- **Dashboard shows the state**: an `unhealthy` event attaches the `unhealthy` system tag to the feature
  (observed via the features API `tags: [1]`), the task processor adds/removes it within seconds; a `healthy`
  event removes it. Verified end-to-end.

### Q4 — Which SDK sends events/exposures to our self-hosted warehouse?

- **`flagsmith-nodejs` (latest 8.1.2): NO events support** — only legacy flag analytics
  (`POST /api/v1/analytics/flags/`). The browser package `flagsmith` (10.0.0) also lacks it.
- **The events surface is `@flagsmith/flagsmith` ≥ 12.4.0** (probed 12.6.0):
  `init({environmentID, api, fetch, enableEvents: true, eventProcessorConfig: {eventsApiUrl, maxBuffer, flushInterval}})`,
  then `identify()`, `getExperimentFlag(feature)` (records a `$flag_exposure` when
  `flag.experiment.inExperiment`), `trackEvent(name, {value})`, `await flushEvents()`.
  Node must pass `fetch` explicitly (the default entry is browser/XHR).
- **Default events URL is `https://events.api.flagsmith.com/` (Flagsmith Cloud)** — self-hosted MUST set
  `eventProcessorConfig.eventsApiUrl` to `https://reins-flagsmith.fly.dev/api/` (SDK appends `v1/events`).
  This is exactly issue flagsmith-nodejs-client #332, now mitigated by the configurable URL.
- **Proof it lands in OUR instance**: after the probe, `experimentation_sdkexperimentationevent` contained
  `$flag_exposure` (value `baseline`) and `ai_probe__quality` (values `0.87`, `0.42`) rows for both probe
  identities; `GET .../experiments/3/exposures/` returned `{"baseline": 2, "candidate": 1}` and
  `.../results/` returned per-variant stats — computed by the worker from our Postgres.
- **Direct HTTP fallback works (SPEC §4 req. 5)**: `POST /api/v1/events/` with header
  `X-Environment-Key: <client OR server-side key>` and body
  `{"events": [{"event": "ai_probe__quality", "identifier": "user_x", "value": 0.93, "timestamp": <ms>},
  {"event": "$flag_exposure", "feature_name": "ai_probe", "identifier": "user_x", "value": "candidate",
  "timestamp": <ms>}]}` → `202 {"accepted": 2, "rejected": []}`. Value is stringified server-side; `$`-prefixed
  names other than `$flag_exposure` are rejected; exposure events require `feature_name`.

### Q5 — Admin API calls to read/update MV weights for one environment

Environment is **not** in Feature Versioning mode (PUTs apply immediately; no draft/publish).

- Read: `GET /api/v1/environments/{env_api_key}/featurestates/?feature={feature_id}` (master key or user token)
  → pick the row with `identity: null, feature_segment: null` (environment default). Weights are in
  `multivariate_feature_state_values: [{id, multivariate_feature_option, percentage_allocation}]`.
- Update: `PUT /api/v1/environments/{env_api_key}/featurestates/{featurestate_id}/` with
  ```json
  {"enabled": true, "feature": 1, "environment": 1,
   "feature_state_value": "<control value string>",
   "multivariate_feature_state_values": [
     {"id": 1, "multivariate_feature_option": 1, "percentage_allocation": 30},
     {"id": 3, "multivariate_feature_option": 2, "percentage_allocation": 20}]}
  ```
  → 200 (verified). Omitting the per-row `id` fails with a uniqueness 400 (gotcha #5). Option ids/keys come from
  `GET /api/v1/projects/{p}/features/{f}/` (`multivariate_options[].id/.key`); weights must total ≤ 100 —
  control takes the unallocated remainder.

### Q6 — Can the "Flagsmith database" warehouse be enabled via API?

**Yes.** `POST /api/v1/environments/{env_api_key}/warehouse-connections/` with
`{"warehouse_type": "postgres", "config": {"source": "flagsmith_database"}, "credentials": null}`
→ 201, status `connected` immediately (verification runs on create; takes no credentials). Done for both
Development (id 1) and Production (id 2). One active connection per environment (409 on a second).
`GET .../warehouse-connections/` returns live event stats (`total_events_received: 6` after our probes).
Dashboard equivalent: Environment Settings → Warehouse → "Flagsmith database" → Enable.

## Other findings that contradict SPEC/research

- SPEC §4 (`flagsmith-nodejs` + `eventsUrl`): the events-capable package is `@flagsmith/flagsmith` 12.4+, with
  `enableEvents` + `eventProcessorConfig.eventsApiUrl` — see Q4. The Reins SDK should use it (or direct HTTP).
- SPEC §5.4 "Flagsmith locks the flag while an experiment runs": not true on 2.295.2 — see Q2.
- SPEC §3 control `"variant": "baseline"`: must be `"control"` — see Q1.
- Research note "CLI: `api <path>` for anything else": correct — the v2 CLI also needs `--api-url <bare host>`
  and project/env context (`-p "Reins Demo" -e <client key>` or `flagsmith.json`).

---

# Langfuse (self-hosted) — added by WS8b (2026-11-27)

Fully self-hosted Langfuse v3 for the "prompts and traces never leave our infrastructure" demo story.
UI + public API: **https://reins-langfuse.fly.dev** (org `reins`, project `reins-demo`).

## Architecture

```
SDKs / Reins ──https──► reins-langfuse.fly.dev        (langfuse/langfuse:3.227.1, web: UI + public API)
                              │  /api/public/* (incl. /otel/v1/traces, /scores, /v2/prompts)
                              ▼
   ┌───────────────┬──────────────────┬───────────────────────┬──────────────────────┐
   │ reins-pg      │ reins-langfuse-  │ reins-langfuse-       │ Tigris bucket        │
   │ db "langfuse" │ clickhouse       │ valkey                │ reins-langfuse-events│
   │ user langfuse │ 25.10.7, 2GB,    │ 8.1-alpine, 512MB,    │ fly.storage.tigris.  │
   │ (direct, TLS) │ 10GB volume      │ 1GB vol, AOF,         │ dev, path-style      │
   │               │ .internal:8123   │ noeviction            │ events/ + media/     │
   │               │   :9000          │ .internal:6379        │                      │
   └───────────────┴──────────────────┴───────────────────────┴──────────────────────┘
                              ▲
              reins-langfuse-worker (langfuse/langfuse-worker:3.227.1, 2GB, internal)
              consumes the BullMQ queue: S3 event files → ClickHouse; CH migrations on boot
```

Ingestion path: web writes event files to Tigris → BullMQ job in Valkey → worker reads the file,
parses, writes to ClickHouse. Prompts/projects/API keys live in Postgres (cached in Valkey).

## Deployed artefacts, versions, sizes, cost (sjc)

| Component | Version | Size | Est. $/mo* |
|---|---|---|---|
| `reins-langfuse` (web) | langfuse/langfuse:**3.227.1** | shared-cpu-1x 2GB ×1 | ~12.70 |
| `reins-langfuse-worker` | langfuse/langfuse-worker:**3.227.1** | shared-cpu-1x 2GB ×1 (+1 standby) | ~12.70 |
| `reins-langfuse-clickhouse` | clickhouse/clickhouse-server:**25.10.7** | shared-cpu-1x 2GB ×1, 10GB vol | ~14.20 |
| `reins-langfuse-valkey` | valkey/valkey:**8.1-alpine** (8.1.12) | shared-cpu-1x 512MB ×1, 1GB vol | ~3.85 |
| Postgres `langfuse` db/user | PG 16.16 | on existing `reins-pg` ($38/mo shared with Flagsmith) | +0 |
| Tigris `reins-langfuse-events` | — | 5GB free tier; demo traffic negligible | ~0 |
| **Total new spend** | | | **≈ $43.50/mo** |

\* using Fly's published iad/ewr machine prices ($6.70/1GB, $3.69/512MB, +$6/GB extra RAM,
$0.15/GB volume); sjc may differ slightly. Standby machine bills only rootfs (~$0.10).
Web was scaled to 1 machine after first deploy (`fly scale count 1 -a reins-langfuse`).

## Operations

```powershell
fly deploy -c deploy/langfuse/web/fly.toml        # web (PG migrations + headless init on boot)
fly deploy -c deploy/langfuse/worker/fly.toml     # worker (CH migrations on boot)
fly deploy -c deploy/langfuse/clickhouse/fly.toml # ClickHouse
fly deploy -c deploy/langfuse/valkey/fly.toml     # Valkey
fly logs -a reins-langfuse-worker                 # ingestion/migration logs
```

Full deploy order and per-component notes: `deploy/langfuse/README.md`.

## Gotchas (verified on the live instance)

1. **Deploy web before worker.** Web applies the Postgres schema (Prisma, 425 migrations) on first
   boot; the worker's ClickHouse migrations and background migrations need that schema present.
2. **Both web machines ran migrations concurrently** on first deploy; second saw "No pending
   migrations" — safe, but expect it when scaling from 0.
3. **One-shot `Redis error connect ETIMEDOUT` per machine at first boot** (DNS propagation);
   ioredis recovers and does not recur. Valkey's `.internal` name and TCP path verified.
4. **BusyBox `nc`/`wget` quirks** when probing from inside machines (no `--password` for wget;
   use `?user=&password=` query params against ClickHouse HTTP).
5. **Sign-up page still renders** with `AUTH_DISABLE_SIGNUP=true`, but POSTing to
   `/api/auth/signup` returns `422 {"message":"Sign up is disabled."}`. Login unaffected.
6. **`fly storage create` attaches creds to ONE app.** For multi-app buckets, copy the printed
   Tigris creds into the other apps' secrets with the Langfuse names
   (`LANGFUSE_S3_EVENT_UPLOAD_ACCESS_KEY_ID` / `..._SECRET_ACCESS_KEY`, same for MEDIA).
7. **ClickHouse needs ≥2GB** on Fly (2GB floor from the brief held; idle RSS ~1.1GB after boot).
8. **v3.227.1 accepts the `x-langfuse-ingestion-version: 4` header** — traces arrive and are
   queryable within seconds. (The header is a v4 "real-time ingestion" toggle; on v3 it is
   accepted and ingestion is already near-real-time. Keep sending it: it's harmless here and
   required when upgrading to v4.)

## Verified API calls (evidence: C:\Users\kvsud\AppData\Local\Temp\opencode\ws8b-probe\evidence-ws8b.json)

1. **Login**: `GET /api/auth/csrf` → `POST /api/auth/callback/credentials` (email+password+csrfToken)
   → 302 to app root (success). Signup blocked (see gotcha #5).
2. **Prompts**: `POST /api/public/v2/prompts` (basic auth pk:sk) with
   `{name:"support_bot", type:"text", prompt:<md>, labels:["production",...]}` → 201 `version: 1`;
   second post → `version: 2`. Read back exactly:
   `GET /api/public/v2/prompts/support_bot?version=2` → 200 with full text, labels, config.
   Prompt response shape: flat object `{name, version, prompt (string for type text), labels, config, ...}`.
3. **OTLP**: `POST /api/public/otel/v1/traces` with headers `Authorization: Basic base64(pk:sk)`,
   `Content-Type: application/json`, `x-langfuse-ingestion-version: 4` and a standard OTLP/JSON
   `resourceSpans` body → 200 (`otel-ingestion-job`, S3 file key under `events/otel/...`).
   `langfuse.observation.type: "generation"`, `.model.name`, `.input/.output`, `.usage_details`,
   and trace-level `langfuse.trace.name` / `langfuse.user.id` / `langfuse.session.id` all mapped
   correctly. Read back: `GET /api/public/traces/{traceId}` → 200 with the GENERATION observation.
4. **Scores**: `POST /api/public/scores` `{traceId, name, value, comment, dataType:"NUMERIC"}` →
   200 `{id}`; visible via `GET /api/public/scores?traceId=...` within ~10–60 s (async pipeline —
   scores lag traces slightly; poll rather than assume synchronous).

**SDK-assumption check**: OTLP endpoint exists since v3.22.0 — v3.227.1 OK. Prompt v2 API shape
matches expectations (`prompt` is a string for text prompts). Scores API is the classic v3 shape.
No contradictions found. Note for the Reins SDK: scores/traces are **not** synchronous on read —
build in a short poll when asserting on them.

