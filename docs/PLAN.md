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
| WS1 | Infra: Flagsmith + Postgres on Fly, verify §9 questions | subagent (kimi-k3) | — | in progress | `deploy/flagsmith/`, `docs/infra.md`, `.env.local` |
| WS2 | SDK core (`packages/sdk`) | subagent (kimi-k3) | SPEC §3–4 | in progress | package + tests + `packages/sdk/README.md` |
| WS3 | Competitor watch (recurring: v1 done Nov 27; next runs at M1, M2, and Nov 29 10:00 IST) | subagent (kimi-k3) | — | done (v1) | `docs/research/competitors.md` |
| WS4 | Track 04 skill draft | subagent (kimi-k3) | SPEC §3, §6 | in progress | `skills/migrate-ai-config-to-flagsmith/` |
| WS5 | Control service: collector + guard + rollout API | subagent | WS1 Q2/Q5, WS2 types | todo | `apps/control` (server) |
| WS6 | Console UI | subagent | WS5 API | todo | `apps/control` (web) |
| WS7 | support-bot example + traffic simulator + judge | subagent | WS2 | todo | `examples/support-bot` |
| WS8 | Langfuse adapter (+ self-host on Fly if feasible) | subagent | WS2 | todo | `packages/sdk` adapter, `deploy/langfuse/` |
| WS9 | knock-knock migration (skill run) + Reins wiring | subagent | WS4, WS2 | todo | PR on knock-knock |
| WS10 | README, docs site, demo script, video | orchestrator + subagent | all | todo | `README.md`, `docs/` |
| WS11 | Packaging bar (D10): GitHub Actions CI + badge, test count, live demo URL, one-command setup | subagent | WS2, WS5 | todo | `.github/workflows/`, `deploy/` |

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
| Nov 27 | WS3 v1 delivered: idea uncontested; top threats turnout, flag-circuit-breaker, ship-safely (spot-checked). D10 recorded. |
