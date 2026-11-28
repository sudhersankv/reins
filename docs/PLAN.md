# Reins — Build Plan and Status Board

Orchestrator: the main session. It plans, writes briefs, reviews every delivery and owns `docs/SPEC.md`.
Workers: subagents on cheap models (see AGENTS.md). Workers never commit; the orchestrator commits after review.

Status values: `todo` · `in progress` · `in review` · `done` · `blocked`

## Milestones (IST)

| Milestone | Target | Exit criteria |
|---|---|---|
| **M0 Foundations** | Nov 27, 23:59 | Flagsmith live on Fly; §9 questions answered; SDK core tested; skill draft; competitor report v1 |
| **M1 Guardrail loop** | Nov 28, 13:00 | Control service collects runs, ramps and auto-rolls back against live Flagsmith with simulated traffic; support-bot example |
| **M2 Product complete** | Nov 28, 23:59 | Console with approvals; experiment mode; Langfuse adapter; skill run on knock-knock; deploy scripts |
| **M3 Submission** | Nov 29, 14:00 | README, docs, demo video, token count recorded, repo public, submitted |

## Workstreams

| ID | Workstream | Owner | Depends on | Status | Output |
|---|---|---|---|---|---|
| WS1 | Infra: Flagsmith + Postgres on Fly, verify §9 questions | subagent (kimi-k3) | — | done | `deploy/flagsmith/`, `docs/infra.md`, `.env.local` |
| WS2 | SDK core (`packages/sdk`) | subagent (kimi-k3) | SPEC §3–4 | done (115 tests) | package + tests + `packages/sdk/README.md` |
| WS3 | Competitor watch (recurring: v1 done Nov 27; next runs at M1, M2, and Nov 29 10:00 IST) | subagent (kimi-k3) | — | done (v1) | `docs/research/competitors.md` |
| WS4 | Track 04 skill | subagent (kimi-k3) | SPEC §3, §6 | done (19 tests, live E2E pass; agent token count pending WS9) | `skills/migrate-ai-config-to-flagsmith/` |
| WS5 | Control service: collector + guard + rollout API | subagent (kimi-k3) | WS1 Q2/Q5, WS2 types | done (119 tests incl. 8 Postgres; hardening re-review in progress) | `apps/control` (server) |
| WS6 | Console UI (`apps/control/web`, package `reins-console`) | subagent (kimi-k3) | WS5 API (docs/control-api.md) | done (71 tests; visually verified at 1280×720) | `apps/control` (web) |
| WS7 | support-bot example + traffic simulator + judge | subagent (kimi-k3) | WS2 | done (32 tests) | `examples/support-bot` |
| WS8 | Langfuse adapter (WS8a) + self-host on Fly (WS8b) | subagent (kimi-k3) | WS2 | done | `packages/sdk` adapter, `deploy/langfuse/` |
| WS9 | knock-knock migration: WS9a skill handles wrappers/aliases/composed prompts + measured Claude Code run (token count); WS9b Reins wiring (optional) | subagent (kimi-k3) | WS4, WS2 | in progress (WS9a) | `skills/.../examples/knock-knock-run.md`; PR on knock-knock on submission day |
| WS10 | README, docs site, demo script, video | orchestrator + subagent | all | in progress (README draft v1 done; TODO: live console screenshot `docs/assets/console-rollback.png`, video link, final test count) | `README.md`, `docs/` |
| WS11 | Packaging bar (D10): WS11a one-command Fly deploy (`scripts/deploy-fly.mjs`, in progress); WS11b CI + badge + test count (todo) | subagent (kimi-k3) | WS2, WS5 | in progress | `scripts/`, `docs/self-hosting.md`, `.github/workflows/` |
| WS12 | Track 01 experiment: WS12a live experiment-mode smoke test + mock rehearsal (in progress); WS12b real-LLM run (needs LLM keys) | subagent (kimi-k3) | WS5 | in progress | `docs/experiment.md` |
| WS13 | Capture tooling: Playwright (local Edge) screenshots for README + recorded live hero scenario (`ai_hero_demo`) + Flagsmith unhealthy screenshot | subagent (kimi-k3) | WS5, WS6 | done v1 (re-capture after rolled-back view fix) | `scripts/capture/`, `docs/assets/` |
| WS14 | Demo video: script done (`docs/demo-script.md`, 11 scenes, 3:00); user records own voice; edit from WS13 footage | user + orchestrator | WS13 | in progress | video file + link |

## Review protocol

1. Worker delivers with a report: what was built, how it was tested, deviations from spec, open issues.
2. Orchestrator spawns an independent reviewer (different model family from the worker) with the brief, the spec and the
   changed files. Reviewer checks: spec conformance, tests actually run and pass, security (no secrets in git), Windows
   compatibility, scope creep.
3. Orchestrator fixes small findings directly, sends large ones back to the worker, then commits.
4. Status board above is updated on every transition.

## Log

| Time (IST) | Event |
|---|---|
| Nov 27 | Research done (5 agents). Product chosen: Reins. Spec v1 written. |
| Nov 27 | WS1 infra, WS2 SDK, WS3 competitor watch, WS4 skill dispatched on kimi-k3. |
| Nov 27 | WS4 delivered (6/6 tests pass, verified); in review (glm-5-3). |
| Nov 27 | WS2 delivered: `@flagsmith/nodejs` 9.5.0, events default "http" (SDK defaults to Cloud events URL, #332 confirmed in source). 98/98 tests, typecheck + build verified. In review (glm-5-3). WS7 dispatched. |
| Nov 27 | WS2 review: ship after fixes (HIGH: unbounded buffers / no 2 MiB chunking; raw NUL bytes in reins.ts). Never-throws, traversal, wire format all verified. Sent back with 13 fixes; `langfuse` option stays a documented no-op until WS8. |
| Nov 27 | WS2 fixes verified by orchestrator: 115/115 tests, typecheck clean, no control bytes. Committed. TODO: add `repository` to packages/sdk/package.json once the GitHub repo exists. |
| Nov 27 | WS1 done: Flagsmith 2.295.2 live at reins-flagsmith.fly.dev (sjc, MPG Basic). Q1–Q6 answered (docs/infra.md). SPEC updated: control value uses reserved key `control`; experiments use a hidden segment (env weights don't affect them; guard completes the experiment with decision control); Feature Health works on OSS. WS4 + WS7 told. |
| Nov 27 | WS4 re-review: 15/17 fixed; NEW HIGH cross-site prompt stealing. Round 3 sent (+ control change, `api --input` create path, live E2E). |
| Nov 28 | WS7 delivered: 17 tests; live setup-flags idempotent (ai_support_bot repaired to `control`/`candidate`); 2-min live simulate = 586 runs, warehouse events 9 → 2353. In review (glm-5-3). Follow-ups: example test expects default variant "baseline" (SDK now "control" via WS8a) — orchestrator fixes after WS8a lands; Production state of ai_support_bot still has old JSON. |
| Nov 28 ~10:30 | WS3 run 3: no new H threats; flagsmith-guardian still zero AI; FlagLedger closer (model-as-flag + cost dashboards) but no prompts/params, no quality evals, no automatic rollback. "Our repo is public" alarm checked: false (private; anonymous API 404; scanner used authenticated gh). README: sharper comparison table, "What we learned building on Flagsmith", "Try it live" (viewer token), test badge 444, skill bench line. |
| Nov 28 ~10:00 | WS12b dispatched: real-LLM hero rollback on new `ai_live_demo` (control claude-sonnet-5-5 grounded vs candidate gemini-3-1-flash-lite answering from memory on a fictional product; judge gpt-5-4-mini, different vendor) + real-LLM Track 01 experiment on ai_support_bot. WS3 run 3 dispatched. |
| Nov 28 | WS9c done: diagnosis (rewrite phase = 55–65% of prompt tokens), new scripts preflight/apply-dev/rewrite-hints --apply, SKILL.md v2 (78-line body, 8-command happy path, "trust the scripts"). knock-knock 3/3 PASS: completion 45.4k → 11.8k (−74%), total 1.42M → 791k (−44%), wall 491 → 189 s; fixture 2/2 at 115k total / 3.0k completion / 15.5 turns; baseline 0/2. Turn target missed (outliers). Accepted (D11: T04 secondary). Orchestrator removed the legacy-npm CLI install hint. 23 + 3 tests. |
| Nov 28 | Drift detection done: dashboard edits mid-rollout → system pause within one tick + `drift_detected` diff, never reverted; resume accepts the new baseline. Live on throwaway `ai_drift_demo` (deleted after). Control 140 + 8 PG, console 90 tests. Deployed, committed. |
| Nov 28 ~08:45 | WS15 done: Langfuse proof — support_bot v3 in self-hosted Langfuse, 875 live runs with PROMPT_STORE=langfuse, traces tagged `variant:concise`/`variant:control`, generations linked to prompt versions, quality scores, input withheld (captureIO off). Screenshots reviewed, README "Langfuse integration" section added. Committed. WS5: out-of-band change (drift) detection dispatched — pause + audit, never auto-revert. |
| Nov 28 ~08:30 | WS9b bench done (real LLM via user's gateway, harness-verified checks): with-skill 3/3 PASS vs without-skill 0/2 (baseline broke tsc, never created flags). Cost too high: median 45 turns, 1.4M total / 45k completion tokens, 89 bash calls. WS9c dispatched: move mechanical work into scripts (apply-dev, rewrite-hints --apply, preflight), tighten SKILL.md, re-bench knock-knock ×3 + fixture ×2; target ≤15 turns, ≤300k total, ≤12k completion. Bench v1 committed as evidence. |
| Nov 28 | Console incident view + merged chart markers (86 tests) deployed by orchestrator (bundle hash verified live); README screenshots re-captured from the live console on ai_hero_demo: cheaper ×0.25 and faster ×0.61 in green, quality −0.448 in red, ROLLED_BACK, Resolve, audit — verified visually. Post-rollback verdict label reworded (commit 7601aee; goes live with the next control deploy → re-capture once at the end). |
| Nov 28 | WS13 done: capture scripts (Playwright + local Edge), live hero recording 3:24 (breach 183 s after start), Flagsmith Health-tab screenshot with the numbers. Orchestrator review of PNGs: console detail shows "NO ACTIVE ROLLOUT" after a rollback (incident vanishes) → API fix queued with WS5, console fix + re-capture on ai_hero_demo after; chart marker labels overlap; README/script wording corrected (Feature Health is on the Health tab, no list chip). Raw .webm kept out of git. |
| Nov 28 | WS12a done: experiment mode proven live (manual workaround), mock rehearsal 4,365 runs / 0 errors; Flagsmith results: concise −33% cost, quality 0.989 vs 1.000 (lift −1.22%, chance_to_win 0) — within the 0.02 tolerance; lifecycle pause/start/complete verified on Flagsmith. Found 2 control bugs (experiment rollout omits other options → 400; control value hard-coded "control" → unparseable JSON) → sent to WS5. SDK default logger now drops debug unless REINS_DEBUG=1 (orchestrator). `docs/experiment.md` written (labelled mock rehearsal). |
| Nov 28 ~05:00 | LLM gateway added by user (own Fly app neon-oai-proxy; /models OK; heavy 429 rate limiting). WS9b bench harness built (fake-server tests 3/3, backoff, model fallback) and running 5 sequential measured runs. Demo script written for the user's voiceover. |
| Nov 28 | WS9a: skill generalised (LLM wrappers, model aliases → env defaults, composed/array prompts, `unresolved` list, ignores agent dirs); 20 tests. Run on a copy of knock-knock: 3 configs (ai_kk_courier/gatekeeper/arbiter), 16 CLI calls / ~509 tokens of CLI output, PARITY PASS 3/3 live, branch compiles. GAP: no measured agent token count — Claude Code headless blocked by past-due billing; harness subagent sessions not exportable. Options: user fixes Claude billing, or a scripted agent loop measured via API usage once LLM keys exist. |
| Nov 28 | Viewer token live (GET-only judge access, whoami, console read-only badge); ai_support_bot seed initial_value fixed via Django shell (Admin API silently ignores it). Control 115+8, console 75 tests. |
| Nov 28 | CI green on GitHub (pnpm 12 needed `allowBuilds: esbuild`); Postgres concurrency tests run in CI. WS5 re-review: **ship** — H1–H3 and all MEDIUM/LOW fixed with evidence; 3 non-blocking LOWs (in-flight set_weight TOCTOU self-heals within a tick; failed breach applyEvent not audited; experiment complete-from-paused not yet proven live → smoke-test in WS12). Viewer token (read-only judge access) in progress. |
| Nov 28 | WS5 hardening done: optimistic concurrency (version column; breach always wins; loser gets 409), rollback_pending blocks human actions, guard keeps evaluating while other side effects retry, draft-first experiments, control arm = all non-candidate runs, streaming 2 MiB cap, ts/UUID/env per-record rejection, cancel action, lock re-acquire. 111 + 8 Postgres tests. Redeployed; console now served at reins-control.fly.dev. Live fix: ai_support_bot Production control value → "control". Committed; CI pushed. |
| Nov 28 | Upstream: mv-options PATCH 500 already reported (#9119, another team). Filed a NEW verified bug instead: keys in `multivariate_options` are dropped on feature create → unlabelled variations that Experimentation ignores — https://github.com/Flagsmith/flagsmith/issues/9154 (reproduced on 2.295.2 OSS, workaround included, no mention of Reins). |
| Nov 28 | WS11a done: `node scripts/deploy-fly.mjs --prefix <name>` proven (cold 14 min, resume 70 s, support-bot ran against it, destroy 13 s, live stack untouched; denylist for `reins` verified by orchestrator). WS6 polish verified headless at 1280×720 (71 tests). Private repo created: github.com/sudhersankv/reins (history scanned for every .env.local secret + DB passwords: clean). User approved: private now / public on Nov 29; knock-knock PR on submission day; file the upstream mv-options bug. |
| Nov 28 | WS6 delivered (56 tests, build 93 kB gz, live data verified read-only). Orchestrator rendered it headless (Edge) in mock mode: strong; polish round sent (mock story must be "cheaper + faster but worse", improvement deltas not warnings, duplicate labels, audit labels/order, legend, 1280×720 above-the-fold). |
| Nov 28 | WS3 run 2: idea still uncontested; new H threats flagsmith-guardian (generic guarded rollouts, Prometheus) and interface-wars (T01+T04). Judging signal: one prize per project → D11 (optimise for T03). |
| Nov 28 | WS5 review: ship after fixes. HIGH: H1 approve-vs-breach lost-update race could raise exposure after a breach; H2 `resolve` could discard an unapplied rollback; H3 a stuck set_weight disabled the guard. Plus experiment-create ordering, control-arm labelling (live ai_support_bot control still "baseline"), streaming size cap, ts window, UUID ids, unknown envs. Sent back with Postgres-backed concurrency tests required. |
| Nov 28 ~04:00 | knock-knock inspected: LLM wrapper `llmJson`, model aliases fast/strong → env defaults, array-joined templated prompts — skill would skip everything. WS9a dispatched (generalise + measured `claude -p` run on a copy). WS3 run 2 dispatched. WS11a one-command Fly deploy dispatched (proof deploy + destroy with a throwaway prefix). WS12 (Track 01 experiment) queued behind WS5 review. |
| Nov 28 | WS8b done: self-hosted Langfuse 3.227.1 on Fly (web, worker, ClickHouse, Valkey, Tigris, MPG db), ~$43.50/mo; prompts/OTLP/scores verified live. Found self-hosted v3 rejects score arrays (Cloud requires them): orchestrator added auto-detect (array first, switch to single on that 400), test + LIVE verification against reins-langfuse (score stored). SDK 139 tests. |
| Nov 28 | **M1 hit.** WS5 done: reins-control live (88 tests). Live proof: 5% canary → auto-rollback in 4 m 32 s on `quality 0.448 vs 0.881, threshold −0.10`, zero errors; weight 0, Flagsmith `unhealthy` tag, audit; candidate starved for the remaining 12-min run (30 runs total). D4 403 shown. In review. |
| Nov 28 | WS6 console dispatched early against docs/control-api.md (WS5 still running its live E2E). Separate workspace package to avoid file conflicts. Note for WS5 review: stray `.e2e-rollout-id` at repo root. |
| Nov 28 | WS7 fixes done (32 tests; offline + force-variant demo aid; safe re-runnable setup-flags). SDK gap closed by orchestrator: `run.end({ latencyMs })` override so judge time never hits the latency guardrail (SDK 138 tests). Secret scan clean (only public URLs). Committed. |
| Nov 28 | WS8a review: HIGH — scores POSTed one object per request but `CreateScoresRequest` is an array (verified in openapi.yml myself); 207 partial success unhandled. Orchestrator fixed both (array batch, 207 logged, never retried) + doc wording (OTLP needs self-hosted ≥ 3.22.0). 137/137. Committed. Ingestion-sunset claim verified true. |
| Nov 28 | WS4 round 3 done: control/no-options convention, prompt-stealing fixed (+2 more bugs), cross-shell `flagsmith api --input` create path, live E2E on Development: 14 CLI calls, ~466 tokens of CLI output, PARITY PASS 2/2, cleaned up. 19/19 tests (verified). Committed. |
| Nov 28 | WS8a delivered: prompts via `GET /api/public/v2/prompts`, traces via OTLP (`/api/public/otel/v1/traces`; worker says legacy ingestion API is sunset — reviewer verifying), scores via `/api/public/scores`; captureIO double-gated; default variant now `control`. 137/137 tests (verified). In review. WS8b (self-host Langfuse on Fly, 2 h timebox) dispatched to the WS1 worker. |
| Nov 28 | WS7 review: ship after fixes (HIGH: "baseline" test vs SDK "control"; MEDIUM: live judge dead by default, latency includes judge, setup-flags re-run could undo a rollout / re-enable a killed flag, cost-blind live mode, no offline switch). Sent back with 11 fixes. Reviewer accidentally sent 36 mock events to Development (harmless). |
| Nov 28 01:40 | Server restart cancelled WS4 r3, WS7, WS8a; state checked (no partial live changes except WS7's ai_support_bot) and all three resumed. WS5 control service dispatched (incl. Fly deploy + live rollback proof on `ai_guard_demo`). M0 slipping ~2 h: skill + example still in progress. |
| Nov 27 | WS8a Langfuse adapter dispatched to the WS2 worker (prompts by version + tracing, direct REST, captureIO off by default). |
| Nov 27 | WS4 fixes delivered: 16/16 tests (verified). Re-review by the original reviewer in progress. Open: PS 5.1 native-arg quoting of inline JSON. |
| Nov 27 | WS4 review: ship after fixes (4 HIGH: `--value @file` not real, unkeyed variants, PS 5.1 UTF-16 crash, interpolated prompts). Sent back with 17 fixes. Ruling: SPEC §3 `prompt` stays required; prompt-less call sites listed as skipped. |
| Nov 27 | WS3 v1 delivered: idea uncontested; top threats turnout, flag-circuit-breaker, ship-safely (spot-checked). D10 recorded. |
