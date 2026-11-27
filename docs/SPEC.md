# Reins — Product Spec (v1)

> Runtime control for AI agents on self-hosted, open-source Flagsmith.
> Prompts, models and parameters become Flagsmith flags. New versions roll out gradually behind
> guardrails on quality, cost and latency, roll back automatically when they regress, and are
> decided by Flagsmith Experimentation. Anything that exposes more users needs a human to approve it.

This file is the contract between all workstreams. If code and spec disagree, the spec wins until
the orchestrator changes the spec. Propose changes in your report; do not silently diverge.

---

## 1. Problem and users

**User:** a team shipping an LLM feature (support bot, copilot, agent) that self-hosts Flagsmith,
usually because prompts, traces and user data must stay on their own infrastructure.

**Problems today:**
1. Changing a prompt or model is a redeploy.
2. LLM regressions are silent: answers get worse, slower or pricier without a single exception.
3. Putting prompt text straight into a flag is "live-coding in production" (Flagsmith's own blog:
   https://www.flagsmith.com/blog/progressive-delivery-llm-powered-features). The blog recommends:
   prompts versioned in a prompt store, the flag chooses the version, evals as metrics, gradual rollout.
4. LaunchDarkly sells this as AgentControl (paid add-on, contact sales). Open-source Flagsmith has
   nothing equivalent.

**Reins implements the architecture Flagsmith's blog recommends, on open-source Flagsmith.**

## 2. Glossary

| Term | Meaning |
|---|---|
| **AI config** | A named bundle `{model, prompt ref, params}` used by one agent or LLM call site. One Flagsmith feature per AI config. |
| **Variant** | One version of an AI config. One Flagsmith multivariate option (with a `key`), or the control value. |
| **Prompt ref** | `name@version`, e.g. `support_bot@3`. Resolved to text by a prompt store. |
| **Prompt store** | Where prompt text lives. `git` (files in the repo, default) or `langfuse`. Never the flag. |
| **Run** | One use of an AI config: a single LLM call or agent turn, with its measured outcome. |
| **Guardrail** | A threshold on a variant's quality, error rate, p95 latency or cost, relative to the baseline. |
| **Rollout** | A staged plan that moves traffic to a candidate variant: 5% → 25% → 50% → 100%. |
| **Experiment** | A Flagsmith Experimentation run at a fixed split that decides a winner with win probability. |
| **Control service** | `apps/control`: collector + guard loop + console + approvals. One Fly app. |

## 3. Flag convention (shared by SDK, control service and the Track 04 skill)

- **Feature name:** `ai_<config_key>`, snake_case. Example: `ai_support_bot`.
- **Feature type:** multivariate. Tag `ai-config` when tags are available.
- **Every value** (the control value and each multivariate option) is a JSON string matching **AIConfigValue v1**:

```json
{
  "reins": 1,
  "variant": "control",
  "model": "anthropic/claude-haiku-4-5",
  "prompt": "support_bot@1",
  "params": { "temperature": 0.3, "max_tokens": 400 }
}
```

| Field | Rule |
|---|---|
| `reins` | Schema version. Must be `1`. |
| `variant` | The **control value always uses `"control"`** (Flagsmith's reserved variant key, verified §9 Q1). Each multivariate option's value uses that option's `key` (e.g. `"candidate"`), because Experimentation attributes exposures by key. `"control"` can never be an option key (Flagsmith rejects it). |
| `model` | `provider/model-id`. Free-form string; the app maps it to its client. |
| `prompt` | Prompt ref `name@version`. Required. Inline prompt text is not allowed in v1. |
| `params` | Optional object of model parameters. Passed through untouched. |

- **A newly migrated config has no multivariate options**: just the control value. Options are added when a candidate
  is introduced (key set via the mv-options endpoint after creation; see docs/infra.md gotchas #2–3).
- **Flag disabled** → the SDK uses code defaults. This is the kill switch.
- **Invalid JSON or schema** → the SDK uses code defaults and logs a warning. Never throws.
- **Event names** for Experimentation metrics: `<feature>__<metric>`, e.g. `ai_support_bot__quality`.
  Metrics: `quality` (Mean, 0..1), `cost_usd` (Mean), `latency_ms` (Mean), `error` (Occurrence),
  plus any app-defined feedback name, e.g. `ai_support_bot__thumbs_up`.

### Git prompt store layout

```
prompts/
  support_bot/
    1.md
    2.md
```

`{{variable}}` placeholders are replaced by `prompt.render(vars)`. Missing variables throw at render time
in development and render as empty strings in production (configurable).

## 4. SDK — package `reins` (`packages/sdk`)

Server-side TypeScript, Node 22+, ESM, no runtime dependency on the control service.

```ts
import { createReins, gitPrompts } from "reins";

const reins = createReins({
  flagsmith: {
    environmentKey: process.env.FLAGSMITH_SERVER_KEY!,
    apiUrl: "https://reins-flagsmith.fly.dev/api/v1/",
    eventsUrl: "https://reins-flagsmith.fly.dev/api/",   // self-hosted Flagsmith-database warehouse
  },
  prompts: gitPrompts({ dir: "./prompts" }),             // or langfusePrompts({...})
  defaults: {
    support_bot: { model: "anthropic/claude-haiku-4-5", prompt: "support_bot@1", params: { temperature: 0.3 } },
  },
  collector: { url: "https://reins-control.fly.dev", apiKey: process.env.REINS_COLLECTOR_KEY },  // optional
  langfuse: { publicKey, secretKey, baseUrl },          // optional: tag traces with variant
  sessionTtlMs: 30 * 60_000,
  logger: console,
});

const cfg = await reins.get("support_bot", { identity: "user_42", sessionId: "conv_9", traits: { plan: "pro" } });
// cfg = {
//   key: "support_bot", feature: "ai_support_bot", variant: "control",
//   model, params, prompt: { ref: "support_bot@1", text, render(vars) },
//   source: "flagsmith" | "default", inExperiment: boolean, runId
// }

const run = cfg.startRun();          // starts latency timer
// ... call the LLM with cfg.model / cfg.prompt.render({...}) / cfg.params ...
await run.end({ inputTokens: 812, outputTokens: 140, costUsd: 0.0004, error: false, score: 0.86 });

await reins.feedback(cfg, "thumbs_up", 1);   // later, user feedback as an event
await reins.flush();                         // before process exit
```

**Behaviour requirements:**
1. `get()` evaluates the flag for the identity, validates the value, resolves the prompt and returns. It **records the
   experiment exposure at this point** (it is the point of use).
2. **Sticky sessions:** the result for `(key, identity, sessionId)` is cached for `sessionTtlMs`, so a conversation never
   switches variant mid-way when weights change. Without `sessionId`, no stickiness beyond Flagsmith's deterministic hashing.
3. **Never throws** because Flagsmith, the collector or Langfuse are unavailable. Falls back to `defaults[key]` with
   `source: "default"`. Throws only on programmer errors (unknown key with no default, missing prompt file for the default).
4. `run.end()` sends: Flagsmith events (`__quality`, `__cost_usd`, `__latency_ms`, `__error`), a collector record
   (if configured), and Langfuse trace metadata (if configured). All buffered; `flush()` drains.
5. If the official Flagsmith Node SDK cannot send events to a self-hosted instance (known issue
   flagsmith-nodejs-client #332), post events directly to `${eventsUrl}v1/events/` using the documented payload.
6. 100% unit-tested public API (vitest), with Flagsmith, collector and Langfuse faked at the HTTP boundary.

## 5. Control service (`apps/control`, Fly app `reins-control`)

Node 22, Hono for the API, React + Vite for the console, Postgres (database `reins` on the same Fly Managed Postgres cluster).

### 5.1 Collector
`POST /v1/runs` (batch, `Authorization: Bearer <collector key>`). Stores
`runs(id, config_key, feature, variant, environment, identity_hash, session_id, latency_ms, input_tokens, output_tokens, cost_usd, error, score, ts)`.
Identity is stored hashed.

### 5.2 Rollout state machine

```
draft ─start─▶ canary(5%) ─approve─▶ ramp(25%) ─approve─▶ ramp(50%) ─approve─▶ full(100%) ─finalize─▶ done
   any state ─guardrail breach─▶ rolled_back ─resolve─▶ done      any state ─manual rollback─▶ rolled_back
   any state ─pause─▶ paused ─resume─▶ previous                    draft ─cancel─▶ done
```

- A `rolled_back` rollout stays visible (console and API) until a human `resolve`s it; a new rollout for the same
  feature and environment is refused with `409 resolve_required` until then. Resolving posts a `healthy` Feature Health event.
- While a rollback's side effects are still pending (e.g. Flagsmith unreachable), every human action is refused with
  `409 rollback_pending`. Rollout rows use optimistic concurrency, so a breach always wins a race with a human approve.

- **The system may make things safer on its own; anything that increases exposure needs a human.**
  Automatic: rollback, pause. Human-approved: start, every step up, finalize.
- Steps change multivariate option weights through the Flagsmith Admin API for one environment
  (`PUT /environments/{key}/featurestates/{id}/` with every mv-value `id`; docs/infra.md Q5).
- `finalize` makes the candidate the control value (with `"variant": "control"`) and removes the losing option (after approval).
- Rollouts and experiments use **separate mechanisms**: rollout = environment-default weights; experiment = Flagsmith's
  own experiment rollout (a hidden system segment). Never run both on one feature at the same time.

### 5.3 Guard loop
Every 30 s, for each active rollout, compare candidate vs baseline over a sliding window (default last 10 min,
min 30 runs per variant before judging):

| Guardrail | Default breach rule |
|---|---|
| quality | candidate mean score < baseline mean − 0.10 |
| error rate | candidate error rate > baseline + 5 pts |
| p95 latency | candidate p95 > baseline p95 × 1.5 |
| cost | candidate mean cost > baseline mean × 1.3 |

All thresholds are configurable per rollout. On breach: set candidate weight to 0 via Admin API, post an `unhealthy`
Feature Health event to Flagsmith (verified working on OSS, §9 Q3; Flagsmith then tags the feature `unhealthy` in its own
dashboard), write an audit entry with the numbers that triggered it, and call an optional webhook. When a human marks the
incident resolved, post a `healthy` event.

### 5.4 Experiment mode
After canary passes, a human may start a Flagsmith experiment at a fixed split instead of ramping. The experiment serves
traffic through its own hidden segment override, so changing environment-default weights does **not** affect experiment
traffic (verified §9 Q2). The guard's breach action in this mode is
`POST /environments/{key}/experiments/{id}/complete/` with `{"rollout_decision": "control"}`, plus the Feature Health event.
Shipping the winner (after human approval) is `complete` with `{"rollout_decision": "variant", "rollout_variant": <option id>}`.
The console shows Flagsmith's own results (win probability, lift) next to Reins' guardrail metrics.

### 5.5 Console
- List of AI configs (features prefixed `ai_` in the project).
- Config page: variants table (model, prompt ref, weight), prompt diff between variants, live per-variant metrics,
  guardrail status, rollout timeline, Flagsmith experiment results, **Approve next step**, **Roll back**, **Pause** buttons,
  and the audit trail (who approved what, when, with which numbers).
- Auth: an admin token (all actions, with `X-Reins-Actor` required on every mutation) and an optional read-only viewer
  token (every GET, mutations → `403 read_only`), both Fly secrets. `GET /api/whoami` tells the console which one it has.

## 6. Track 04 skill — `migrate-ai-config-to-flagsmith` (`skills/`)

Takes a coding agent through moving hard-coded AI settings to Flagsmith, using **only the official Flagsmith CLI** plus
`git`, `gh`, `rg`/`grep`. Independent of the Reins SDK so it can be merged into Flagsmith's official skills repo.

1. **Inventory:** find hard-coded system prompts, model ids and model params. Output a compact plan file.
2. **Approve plan:** show a ≤15-line table, wait for the human.
3. **Create in dev:** `flagsmith feature create` (disabled) with the control value from §3 (`"variant": "control"`, no
   multivariate options), then `flag enable` in the dev environment only.
4. **Rewrite code:** replace constants with a flag read (plain Flagsmith SDK, or Reins if the repo uses it). The old values
   stay in code as defaults.
5. **Verify parity:** `flagsmith eval <feature> --identity <id> --json --jq ...` proves the flag returns exactly the old
   values, so behaviour is unchanged.
6. **Ship:** branch, commit, `gh pr create` with the plan, diff summary and parity results.
7. **Promote:** copy flags to production only after explicit human approval.

Every CLI call uses `--json --jq` to fetch only needed fields. Record the token count of the demo run.

## 7. Showcases

- `examples/support-bot`: the smallest possible Reins app plus a traffic simulator and an LLM judge. A stranger runs it in
  5 minutes. Used to demo the guardrail rollback.
- **knock-knock** (separate repo): the couriers' and Moderator's prompts become AI configs. The Track 04 skill opens the
  migration PR. Used for the hero demo and the Track 01 experiment ("how much should an AI courier lie?").

## 8. Deploy (Fly.io only, never local Docker)

| App | What |
|---|---|
| `reins-flagsmith` | Official Flagsmith image (pinned tag). Processes: `app` (serve), `worker` (task processor). `release_command = migrate`. `EXPERIMENTATION_ENABLED=true`. |
| Fly Managed Postgres | Databases `flagsmith` and `reins`. |
| `reins-control` | Control service. |
| `reins-langfuse` (optional) | Self-hosted Langfuse if feasible; Langfuse Cloud otherwise. |

Deploy files live in `deploy/`. Local Docker users get `deploy/local/docker-compose.yml` (official file + control service),
documented but never run by us.

## 9. Open questions — all answered on the live instance (details and payloads: `docs/infra.md`)

| # | Question | Answer |
|---|---|---|
| Q1 | Is the control value a labelled variation? | Yes, reserved key `control`. |
| Q2 | Weights during an experiment? Stop via API? | Experiment uses a hidden segment; env weights don't affect it. `pause`, `complete` (decision control/variant/disable) and `PATCH .../rollout/` all work. |
| Q3 | Feature Health on OSS? | Yes. Webhook provider; `unhealthy` tags the feature in the dashboard. `reason` needs `text_blocks` and `url_blocks`. |
| Q4 | Which SDK sends events to self-hosted? | Events need `eventsApiUrl` pinned (SDKs default to Cloud). Direct `POST /api/v1/events/` with `X-Environment-Key` works (202). |
| Q5 | Update MV weights? | `PUT /environments/{key}/featurestates/{id}/` including every mv-value `id`. Option keys via `PUT .../mv-options/{id}/` (PATCH 500s). |
| Q6 | Enable warehouse via API? | Yes, `POST /environments/{key}/warehouse-connections/` with `source: flagsmith_database`. |

## 10. Out of scope for v1

Browser SDK, non-TypeScript SDKs, multi-armed bandits, offline eval datasets, RBAC, a Flagsmith fork, PostHog.
