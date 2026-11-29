# Submission form — answers to paste

## Part 1

**Which tracks are you entering?**
Track 3 (Build on Open Source Flagsmith), Track 4 (Flagsmith Agent Skills), Track 1 (Test Something Real).

**Demo video:** *(your YouTube/Loom link — must be under 3 minutes)*

**GitHub repository:** https://github.com/sudhersankv/reins

**Live demo or deployment:** https://reins-control.fly.dev

**What did you build, and what problem does it solve? Who would use it, and how does it work?**

Reins is a safety layer for AI agents, built on self-hosted Flagsmith.

The problem: teams that run AI agents change prompts and models every week, and when a change makes the agent worse,
nothing crashes. In our test, a model ten times cheaper answered "around $99 a month" when the real price was "$24 per
seat per month". Zero errors, so error dashboards stay green while customers get wrong answers.

Who it's for: any team shipping an LLM feature (support bots, copilots, agents) that wants to change prompts and models
without gambling, especially teams that self-host for data control.

How it works: each agent config (model, prompt version, settings) is one Flagsmith multivariate flag; the prompt text
stays in git or Langfuse and the flag points at a version. The Reins SDK reads the config per user and keeps a
conversation on one variant. Every answer is scored by an independent judge model and its cost, latency and errors are
recorded. A new config starts at 0%; a named person starts it at 20%. Every 30 seconds the Reins guard compares it with
the current config. If quality drops past a limit (or cost, latency or errors), Reins sets the new config back to 0%
through Flagsmith's Admin API and reports the incident to Flagsmith Feature Health. Reins may only make things safer on
its own: every step up (20 → 50 → 100%) needs a named human, and edits made directly in Flagsmith pause the rollout.
When a change looks good, experiment mode lets Flagsmith Experimentation pick the winner.

Proven with real models: Claude Haiku replacing Claude Sonnet was 10× cheaper with zero errors, scored 0.14 vs 1.00 on
quality, and was rolled back automatically about a second after crossing the limit at a 20% canary. Open source, one
command to self-host the whole stack (Flagsmith, Reins, optionally Langfuse) on Fly.io, 444 tests in CI.

**Which parts of Flagsmith did you use?**

- Self-hosted Flagsmith 2.295.2 (official image) with Postgres, on Fly.io.
- Multivariate flags (one per agent config; the reserved `control` variant plus keyed options) and percentage splits.
- Identities: per-user evaluation, so a conversation stays on one variant.
- Admin API: reading and setting environment weights (`PUT /environments/{key}/featurestates/{id}/`), mv-options,
  features, metrics and experiments.
- Feature Health: a webhook provider; Reins posts `unhealthy` with the breach numbers and `healthy` when resolved.
- Experimentation: SDK events (`ai_<name>__quality`, `__cost_usd`, `__latency_ms`, `__error`, exposures) into the
  "Flagsmith database" warehouse; metrics, experiments (create, start, pause, complete) and results.
- Kill switch: disabling the flag sends every request to the safe defaults in code.
- Flagsmith CLI v2 (`--json --jq`, `api`, `eval`, `feature`, `flag`) in the Agent Skill.
- The Node SDK's event format (we post it directly, because the SDK defaults its events URL to Flagsmith Cloud).

## Part 2

**[Track 1] Walk us through your experiment**

Hypothesis: a concise, grounded prompt cuts cost per answer by at least 30% without lowering answer quality by more
than 0.02.

Variants behind the flag `ai_support_bot` (Development): control = claude-sonnet-5-5 with prompt support_bot@1
(thorough, max_tokens 500); treatment `concise` = the same model with prompt support_bot@3 (2–3 sentences, smaller
retrieval window, max_tokens 180). Same model on both arms, so the prompt is the only change. Split 50/50 with a
Flagsmith experiment; a third option stayed at 0%.

Metric: primary `ai_support_bot__quality` (Mean, higher is better), the judge score 0–1 sent by the Reins SDK as a
Flagsmith event on every answer; secondary cost per answer and latency. Exposures are recorded when the config is read.
Judge: gpt-5-4-mini at temperature 0, a different vendor from the answering model.

Traffic: real model calls, simulated users (about 200 identities, ~1–1.5 requests a second).

Results: 300 users enrolled (155 control / 146 concise). Quality 1.000 vs 0.999 (Flagsmith lift −0.1%, credible interval
−0.27% to +0.07%: equal within noise). Cost per answer $0.003043 → $0.001828 (−40%). p95 latency 2.57 s → 2.20 s.
Flagsmith's result: "Consider rolling out concise". The hypothesis holds. We completed the experiment at control so the
demo's baseline stays stable; in production, finalising would make concise the new control.
Write-up: https://github.com/sudhersankv/reins/blob/main/docs/experiment.md

**[Track 1] Experiment results (screenshots):** upload
`docs/assets/flagsmith-experiment.png` (Flagsmith's experiment results page) — optionally also
`docs/assets/console-rollback-live.png` and `docs/assets/flagsmith-unhealthy-live.png`.

**[Track 3] How did you build on self-hosted Flagsmith?**

How we run it: the official `flagsmith/flagsmith:2.295.2` image on Fly.io (web + task processor, migrations as the
release command) with Fly Managed Postgres, Experimentation enabled with the Flagsmith-database warehouse, and Feature
Health. We also self-host Langfuse 3.227.1 next to it.

What we built around it:
- The Reins SDK (TypeScript): reads an agent config from a Flagsmith flag, sticky per conversation, sends Experimentation
  events to the self-hosted instance, falls back to code defaults if anything is down.
- The Reins control service: a collector, a guard loop that compares variants on quality, cost, latency and errors and
  rolls back through the Admin API, a rollout state machine where every exposure increase needs a named human, Feature
  Health incidents, experiment mode, and detection of edits made directly in Flagsmith.
- A console and a presentation page (live at reins-control.fly.dev, read-only access for judges).
- A Langfuse integration Flagsmith doesn't have: prompts loaded by version, every answer traced with its variant.

How another developer reuses it: `node scripts/deploy-fly.mjs --prefix <name> --yes` deploys and bootstraps the whole
stack on their own Fly account (Flagsmith with admin, project, environments, keys, warehouse and Feature Health; the
Reins service; optionally Langfuse), idempotent and resumable, with `--destroy` to tear it down. Then 8 lines of SDK
code in their agent (README), and a support-bot example with a traffic simulator and a mock mode that needs no keys. Docs: docs/self-hosting.md, docs/infra.md (every verified API call and gotcha). We also reported a
Flagsmith bug we found: Flagsmith#9154.

**[Track 4] What does your skill do?**

`migrate-ai-config-to-flagsmith` takes an agent from a codebase with hard-coded AI settings (system prompts, model ids,
temperatures) to the same behaviour served from Flagsmith flags, with a pull request.

Workflow: preflight (auth, project, environment in one call) → inventory (finds LLM call sites, including wrapper
functions, model aliases resolved through env defaults, and prompts composed from template arrays; never prints prompt
text) → STOP for the human to approve the plan → create each feature disabled with `flagsmith api … --input` and enable
it in the dev environment only (`flagsmith flag enable --yes`) → `flagsmith eval --json --jq` parity check: every flag
must return exactly the old model, prompt and params → code rewrite with the old values kept as defaults → branch,
commit, `gh pr create` → STOP before production; promotion re-checks the value and re-runs parity in prod.

CLI commands: `flagsmith auth status`, `config`, `project list`, `environment list`, `api` (create), `flag enable`,
`flag get`, `feature get`, `eval`, `flag disable` (rollback), all with `--json --jq`.

Safety: features are created disabled; only the dev environment is enabled; parity must pass before the PR; production
needs explicit approval and a second parity run; rollback is `flag disable` (code defaults take over); scripts refuse to
overwrite a feature whose value differs.

Tested with: claude-sonnet-5-5 (fallback claude-haiku-4-5 on rate limits) in our own measured agent harness, on the
real codebase of a Three.js game (knock-knock). Result PR: https://github.com/sudhersankv/knock-knock/pull/1.
With the skill 3/3 runs completed the whole job; without it 0/2.

**[Track 4] Token count for your demo run**

Measured with the bench harness on the same job as the PR in the demo (3 call sites in knock-knock, claude-sonnet-5-5):
median run 790,892 total tokens (779,084 prompt incl. 108,402 cached, 11,808 completion), 43 turns, 188 s; best run
363,046 total / 9,025 completion. On a small 2-call-site fixture: 100,271–129,737 total / 2,922–3,103 completion.
Without the skill the same job failed both times (0/2). Raw results:
https://github.com/sudhersankv/reins/tree/main/skills/migrate-ai-config-to-flagsmith/bench/results

## Part 3

**What did you like about Flagsmith, and what would you improve?**

Liked: Experimentation works fully on the open-source, self-hosted edition, and the "Flagsmith database" warehouse made
it possible to run real experiments without extra infrastructure. Feature Health is a great hook for automation, and it
works on open source too. The v2 CLI's `--json --jq` and `eval --test` are excellent for agents. The Admin API covers
everything we needed, and the docs for experiments are clear.

What got in the way:
- The JS/Node SDKs default the events URL to Flagsmith Cloud, so a self-hosted setup silently loses every exposure
  unless you pin it.
- Keys in `multivariate_options` are dropped when creating a feature, leaving variants Experimentation can't attribute
  (we filed Flagsmith#9154). PATCH on mv-options returns 500 (#9119), and `initial_value` can't be changed through the
  Admin API.
- Experiments serve through a hidden segment override, so changing environment weights doesn't affect experiment
  traffic; the docs still say the flag is locked. Worth documenting.
- Postgres JIT can make experiment queries time out (#9132); managed Postgres can't `ALTER DATABASE`, so we had to pass
  `jit=off` per connection.

What we'd want next: a first-class "AI config" flag type (model + prompt version + params), guarded rollouts with
automatic rollback in open source, and a Langfuse integration.
