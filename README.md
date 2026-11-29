<h1><img src="docs/assets/brand/reins-logo-dark.svg#gh-light-mode-only" alt="Reins" height="44"><img src="docs/assets/brand/reins-logo.svg#gh-dark-mode-only" alt="Reins" height="44"></h1>

**Runtime control for AI agents on self-hosted, open-source Flagsmith.**

Your agent's prompt, model and parameters become a Flagsmith flag. A new version rolls out to 5% of
traffic, Reins watches its **answer quality, token cost and latency** next to the current version,
and rolls it back automatically when it gets worse, even when nothing throws an error. Anything that
exposes more users waits for a named human to approve it.

[![CI](https://github.com/sudhersankv/reins/actions/workflows/ci.yml/badge.svg)](https://github.com/sudhersankv/reins/actions/workflows/ci.yml)
![tests](https://img.shields.io/badge/tests-444-informational)
![license](https://img.shields.io/badge/license-MIT-blue)

> Built for TOGGLEWARS, the Flagsmith Experimentation Hackathon. **Track 03: Build on Open Source
> Flagsmith.** Also entered: Track 04 ([Agent Skill](skills/migrate-ai-config-to-flagsmith)) and Track 01
> ([experiment](docs/experiment.md): a concise prompt cut cost per answer by 40% at equal quality, decided by Flagsmith
> Experimentation on real model calls).

---

## The problem

Teams shipping LLM features change prompts and models every week, and every change is a gamble:

1. **LLM regressions are silent.** A cheaper model or a "leaner" prompt gives confidently wrong
   answers. No exception, no 5xx, no alert. Error-rate monitoring sees nothing.
2. **Changing a prompt is a redeploy**, and rolling it back is another one.
3. **Putting prompt text straight into a flag is "live-coding in production"**, as Flagsmith's own
   [blog on progressive delivery for LLM features](https://www.flagsmith.com/blog/progressive-delivery-llm-powered-features)
   puts it. It recommends prompts in a versioned store, the flag choosing the version, evals as
   metrics, and a gradual rollout.

LaunchDarkly sells this as AgentControl, a paid add-on. Open-source Flagsmith has nothing
equivalent. **Reins implements the architecture Flagsmith's blog recommends, on the Flagsmith you
already self-host.**

## What it looks like

A support bot for a fictional product runs on **Claude Sonnet** with a prompt grounded in its knowledge base. A
candidate config swaps in **Claude Haiku** with a lean prompt that answers from memory, and goes to 20% of traffic.
It is **10× cheaper, 1.5× faster and throws zero errors**. It is also wrong: answers are scored by an independent
judge model (GPT-5.4 mini), and quality falls to about **0.14 against 1.0**. Reins rolls it back on its own:

![Reins console after an automatic rollback with real models](docs/assets/console-rollback-live.png)

What "quietly wrong" looks like, from that run ([more examples](docs/assets/live-examples.md)):

> **Q: How much does the Pro plan cost?**
> **Control (Sonnet, grounded):** "The Pro plan costs **$24 per seat per month** when billed monthly, or $240 per seat
> per year…" — judge 1.0
> **Candidate (Haiku, from memory):** "The Pro plan runs you **around $99 a month**, though pricing can vary depending on
> your region and any current promos we might be running." — judge 0.0

The rollback sets the candidate back to 0% through Flagsmith's Admin API, posts an `unhealthy` Feature Health event
with the numbers to Flagsmith's own dashboard, and leaves the incident in the console until a human resolves it.
Real models through an OpenAI-compatible gateway, simulated users. An earlier run with the deterministic mock LLM
rolled back 4 min 32 s after a 5% canary on `quality 0.448 vs 0.881` ([transcript](apps/control/docs/e2e-proof.md)).

![Flagsmith's Feature Health tab after the rollback](docs/assets/flagsmith-unhealthy.png)

## Try it live

The authors' self-hosted stack is running on Fly.io. The console is open read-only for judges:

| | URL | Access |
|---|---|---|
| Reins console | https://reins-control.fly.dev | token `8364f0fca2799b936f62d61974daa9bc` (read-only: every view, no actions), any name |
| Self-hosted Flagsmith | https://reins-flagsmith.fly.dev | shown in the video |
| Self-hosted Langfuse | https://reins-langfuse.fly.dev | shown in the video |

Open `ai_live_demo` (real models) or `ai_hero_demo` (mock LLM) to see an automatic rollback, its breach numbers and
the audit trail.

## How Flagsmith is used

Flagsmith is not a side integration here; it is the control plane. Take Flagsmith away and Reins has no traffic split,
no variants, no kill switch, no experiments and no incident record.

| Flagsmith feature | What Reins does with it |
|---|---|
| **Multivariate flags** | One flag per AI config (`ai_<name>`). Each variant's value is a small JSON document: model, prompt **version**, params. The control value is Flagsmith's reserved `control` variant. |
| **Identities + percentage splits** | Which user gets which variant. The SDK keeps a conversation on one variant even while weights change. |
| **Admin API** | The guard moves traffic step by step (5 → 25 → 50 → 100%) and sets the candidate back to 0% on a breach. |
| **Feature Health** | A rollback posts an `unhealthy` event with the numbers, so Flagsmith's own dashboard shows the incident on the feature's Health tab (`guardrail: quality — 0.453 vs 0.9, threshold −0.10`). |
| **Experimentation** | Every run sends `ai_<name>__quality`, `__cost_usd`, `__latency_ms` and `__error` events to the self-hosted warehouse. Experiment mode lets Flagsmith's Bayesian engine pick the winner; shipping it is one approved click. |
| **Kill switch** | Disabling the flag sends every request to the safe defaults in code. |
| **Self-hosting** | Everything runs on official Flagsmith images on your own infrastructure. Prompts, traces and user data never leave it. |

## Quickstart

### 1. See it work in one minute (no keys, no servers)

```powershell
pnpm install
pnpm --filter support-bot-example simulate -- --offline --force-variant control    # quality ≈ 1.00
pnpm --filter support-bot-example simulate -- --offline --force-variant candidate  # quality ≈ 0.05, zero errors
```

### 2. Run the whole stack on your own Fly.io account (one command)

```powershell
node scripts/deploy-fly.mjs --prefix acme --yes                  # Flagsmith + Reins control
node scripts/deploy-fly.mjs --prefix acme --with-langfuse --yes  # + self-hosted Langfuse
node scripts/deploy-fly.mjs --destroy --prefix acme              # tear it all down
```

Creates Managed Postgres, Flagsmith (bootstrapped: admin, project, environments, keys, warehouse,
Feature Health), the Reins control service and console, and optionally Langfuse. Idempotent and
resumable. Cold deploy ≈ 14 min, teardown ≈ 15 s. See [docs/self-hosting.md](docs/self-hosting.md).

### 3. Add Reins to your agent

```ts
import { createReins, gitPrompts } from "reins";

const reins = createReins({
  flagsmith: { environmentKey: process.env.FLAGSMITH_SERVER_KEY!, apiUrl: "https://flagsmith.example.com/api/v1/" },
  prompts: gitPrompts({ dir: "./prompts" }),           // prompts/support_bot/1.md, 2.md, ...
  defaults: { support_bot: { model: "anthropic/claude-haiku-4-5", prompt: "support_bot@1" } },
  collector: { url: "https://acme-control.fly.dev", apiKey: process.env.REINS_COLLECTOR_KEY! },
});

const cfg = await reins.get("support_bot", { identity: user.id, sessionId: conversation.id });
const run = cfg.startRun();
const answer = await callYourLLM(cfg.model, cfg.prompt.render({ question }), cfg.params);
await run.end({ inputTokens, outputTokens, costUsd, score: await judge(answer) });
```

If Flagsmith, the collector or Langfuse is down, `get()` returns your code defaults and nothing
throws. Full API: [packages/sdk/README.md](packages/sdk/README.md).

## How it works

```
your agent ── reins SDK ──► Flagsmith (self-hosted)        flag = which prompt version + model
    │                         ▲   ▲   └─ Experimentation    events: quality, cost, latency, errors
    │                         │   └──── Feature Health      "unhealthy" on rollback
    │  runs                   │ Admin API (weights)
    └──────────► Reins control service (Fly)
                   collector → guard loop (every 30 s) → rollout state machine → console
    └─ (optional) Langfuse (self-hosted): prompt versions + traces tagged with the variant
```

**Guardrails** (per rollout, configurable): the candidate's mean quality drops more than 0.10 below
control, its error rate rises more than 5 points, its p95 latency exceeds 1.5× control, or its cost
exceeds 1.3× control. At least 30 runs per variant before judging.

**The safety rule:** the system may make things safer on its own (roll back, pause). Anything that
exposes more users (start, every step up, finalize) needs a named human, recorded in the audit trail.
Concurrent approve-vs-breach races are resolved in favour of the breach. If someone edits the flag in the Flagsmith
dashboard mid-rollout, Reins notices within one guard tick, pauses, and shows what changed; it never reverts a human's
edit on its own.

## What's in the box

| Part | Path | |
|---|---|---|
| SDK | [`packages/sdk`](packages/sdk) | `reins` on npm (TypeScript). Flag → model, prompt, params; sticky sessions; events to self-hosted Experimentation; never throws. |
| Control service + console | [`apps/control`](apps/control) | Collector, guard loop, rollout state machine, approvals, Feature Health, experiments. API: [docs/control-api.md](docs/control-api.md). |
| Langfuse integration | [`packages/sdk`](packages/sdk/README.md#langfuse) | Prompts loaded by version from Langfuse; every run traced with its variant, tokens, cost and score. Flagsmith has no Langfuse integration today. |
| One-command self-host | [`scripts/deploy-fly.mjs`](scripts/deploy-fly.mjs) | The whole stack on your Fly account. |
| Showcase | [`examples/support-bot`](examples/support-bot) | Support bot, traffic simulator, LLM judge, mock mode. |
| Agent Skill (Track 04) | [`skills/migrate-ai-config-to-flagsmith`](skills/migrate-ai-config-to-flagsmith) | Moves hard-coded prompts, model ids and params out of a codebase into Flagsmith with the official CLI, dev first, parity-checked, human-approved. Measured on a real game codebase: with the skill 3/3 runs succeed (median 11.8k completion tokens); without it 0/2. The resulting migration: [knock-knock#1](https://github.com/sudhersankv/knock-knock/pull/1). |

## Langfuse integration

Flagsmith has no Langfuse integration today; Reins adds one in both directions. The flag picks a prompt **version**,
the SDK loads that version from Langfuse (falling back to git if Langfuse is down), and every run becomes a Langfuse
trace tagged with its Flagsmith variant, tokens, cost, latency and quality score. Prompt and answer text are **not**
sent unless you set `captureIO: true`; identities are sent only as hashes. Verified on self-hosted Langfuse 3.227.1:

![A Langfuse trace tagged variant:concise, linked to prompt support_bot@3, with input withheld](docs/assets/langfuse-traces.png)

## How Reins differs

| | Error-rate kill switches | Guarded rollouts on HTTP metrics (5xx, p99) | Model-choice flags + cost dashboards | LaunchDarkly AgentControl | **Reins** |
|---|---|---|---|---|---|
| Catches a quietly worse answer (no errors) | ✗ | ✗ | ✗ | ✓ | **✓** |
| Guardrail on token cost per variant, at runtime | ✗ | ✗ | after the fact | ✓ | **✓** |
| Rolls back automatically | ✓ | ✓ | ✗ | ✓ | **✓** |
| Prompt + model + params as one versioned config | ✗ | ✗ | model only | ✓ | **✓** |
| Prompt text kept out of the flag (git or Langfuse) | — | — | — | ✓ | **✓** |
| Open source, self-hosted, on Flagsmith | varies | varies | varies | ✗ (paid add-on) | **✓** |

## What we learned building on Flagsmith

Everything below was verified on a live self-hosted Flagsmith 2.295.2; details and payloads in [docs/infra.md](docs/infra.md).

- **Experiment events go to Flagsmith Cloud by default.** The JS and Node SDKs default their events URL to
  `events.api.flagsmith.com`; self-hosters must pin it or lose every exposure silently. The Reins SDK derives it from
  your API URL.
- **The control value is a labelled variant called `control`.** It's reserved: an option can't use that key, and
  experiment results bucket control traffic under it.
- **Experiments run through a hidden segment override.** Changing environment weights doesn't touch experiment traffic,
  so a rollback during an experiment has to complete the experiment, not edit weights.
- **Keys passed in `multivariate_options` at feature creation are silently dropped**, which leaves variants Experimentation
  can't attribute. We reported it: [Flagsmith#9154](https://github.com/Flagsmith/flagsmith/issues/9154).
- **Feature Health works on open source.** A webhook provider plus an `unhealthy` event puts the incident, with your
  text, on the feature's Health tab. The `reason` needs both `text_blocks` and `url_blocks`.
- **Postgres JIT can make experiment queries time out** ([#9132](https://github.com/Flagsmith/flagsmith/issues/9132)).
  Managed Postgres won't let you `ALTER DATABASE`, so we pass `options=-c jit=off` in the connection string.

## Known limitations

- One control-service machine; a Postgres advisory lock keeps a second instance from running the guard loop, but there
  is no hot standby.
- The `X-Reins-Actor` name is trusted as given (v1); there is no per-user login yet.
- Experiment mode uses the default guardrail thresholds; custom thresholds apply to rollouts only.
- Latency includes the SDK's retries, so a rate-limited LLM gateway can trip the latency guardrail. In our real-LLM
  experiment it did, twice, before we ran the final measurement.
- The SDK is TypeScript only.

## Docs

[SPEC](docs/SPEC.md) · [Decisions](docs/DECISIONS.md) · [Self-hosting](docs/self-hosting.md) ·
[Infrastructure and verified Flagsmith API notes](docs/infra.md) · [Control API](docs/control-api.md)

Along the way we found and reported a Flagsmith bug that silently breaks experiment attribution:
[Flagsmith#9154](https://github.com/Flagsmith/flagsmith/issues/9154).

## License

MIT. The agent skill is Apache-2.0 so it can be merged into Flagsmith's skills repository.
