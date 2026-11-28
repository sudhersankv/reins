# support-bot example — Reins in 5 minutes

The smallest realistic Reins app: a support bot for a fictional product (**Acme Cloud**) whose
**prompt + model + parameters are a Flagsmith multivariate flag** (`ai_support_bot`). A traffic
simulator and a judge make the demo's hero moment reproducible:

> A candidate config (cheaper small model + a "lean" prompt that answers from memory) rolls out
> to 5% of traffic. Nothing errors — but answer quality quietly collapses, and the Reins guard
> rolls it back automatically. Error-rate monitoring would see nothing.

Everything runs in **mock mode by default: zero API keys, zero setup**.

## Quickstart (mock mode, no keys)

From the repo root (Node 22.9+, pnpm 12):

```powershell
pnpm install

pnpm --filter support-bot-example chat -- --offline       # talk to the bot
pnpm --filter support-bot-example simulate -- --offline --users 20 --rps 5 --minutes 1
```

The SDK (`packages/sdk`) is built automatically by the `pre*` scripts before
every `chat` / `simulate` / `setup-flags` / `test` run — a clean clone works first try.
(`pnpm --filter reins build` is the equivalent manual step.)

`--offline` (or `REINS_OFFLINE=1`) guarantees nothing touches the network: the bot runs on its
**code defaults** (the grounded control config). Ask `How do backups work?` or
`What uptime SLA do you offer?`; the dim footer shows `variant / model / prompt / source /
score / cost / latency` for every answer.

### Rehearse the hero moment offline (demo aid)

```powershell
pnpm --filter support-bot-example simulate -- --offline --force-variant control    # score ≈ 1.00
pnpm --filter support-bot-example simulate -- --offline --force-variant candidate  # score ≈ 0.05, zero errors
```

`--force-variant` injects a static flag source that always serves that variant — it **bypasses
Flagsmith entirely** and exists only to rehearse the demo without a server.

## What it shows

| Piece | File | What it does |
|---|---|---|
| Bot | `src/bot.ts` | `answer()` → `reins.get("support_bot")` → retrieve KB context → render prompt → LLM → judge → `run.end({tokens, cost, error, score})` |
| Flag values | `src/variants.ts`, `src/setup-flags.ts` | control = large model + `support_bot@1` (grounded), option key `candidate` = small model + `support_bot@2` (lean), option key `concise` = large model + `support_bot@3` (concise-grounded, Track 01 experiment arm), both at weight 0 |
| Prompts | `prompts/support_bot/1.md` (grounded, `{{context}}`) · `2.md` (from memory, no context) · `3.md` (concise grounded, ≤3 sentences) | git prompt store, SPEC §3 |
| Knowledge base | `data/faq.json` | 26 Acme Cloud FAQ entries with reference answers + key facts |
| Mock LLM | `src/mock-llm.ts` | deterministic, seedable; models the quality regression (below) |
| Judge | `src/judge.ts` | mock: key-fact coverage 0..1 · live: LLM-as-judge, null on parse failure |
| Simulator | `src/simulate.ts` | `--users --rps --minutes --seed`; live per-variant score/cost/latency/error summary; thumbs-up feedback correlated with score |
| Chat | `src/chat.ts` | interactive CLI with the variant footer |

## How the regression is modelled (mock LLM)

The mock emulates two models (`acme/cloud-large`, `acme/cloud-small`) with realistic price and
latency profiles, and how each prompt changes behaviour:

- **Prompt v1 (control)** embeds the `## Knowledge base` context block → the mock "reads" it and
  answers with the reference facts intact → judge score ≈ **1.0**. More input tokens → pricier.
- **Prompt v2 (candidate)** drops the context ("answer from memory, briefly") → the mock answers
  from built-in knowledge of the FAQ. A seeded **45%** of answers confidently state **garbled
  facts** with plausible substitutions (`99.95%` → `99.5%`, `30 days` → `7 days`); the rest are
  vague and unspecific → mean score ≈ **0.05–0.2**. **It never throws and never errors** — the
  regression is invisible to error rates.

Determinism: all randomness derives from `hash(seed, model, prompt)`, so the same request always
produces the same response regardless of concurrency. Tune with `MOCK_DEGRADE_RATE`, `MOCK_SEED`,
`MOCK_SLEEP_SCALE` (wall-clock multiplier; the simulator defaults to `0.1` to run fast).

## Live Flagsmith mode

The repo-root `.env.local` carries the shared dev instance. Variables used here:

| Variable | Used for |
|---|---|
| `FLAGSMITH_API_URL` | e.g. `https://reins-flagsmith.fly.dev/api/v1/` |
| `FLAGSMITH_EVENTS_URL` | events ingestion, `https://reins-flagsmith.fly.dev/api/` |
| `FLAGSMITH_ENV_DEV_SERVER_KEY` | server-side SDK key for Development (or set `FLAGSMITH_SERVER_KEY`) |
| `FLAGSMITH_ADMIN_API_KEY` · `FLAGSMITH_PROJECT_ID` · `FLAGSMITH_ENV_DEV_CLIENT_KEY` | `setup-flags` only (Admin API) |
| `REINS_COLLECTOR_URL` · `REINS_COLLECTOR_KEY` | optional: send run records to the control service |

```powershell
pnpm --filter support-bot-example setup-flags   # idempotent; prints what it created/verified
pnpm --filter support-bot-example simulate -- --users 30 --rps 5 --minutes 2
```

`setup-flags` creates (or verifies) the `ai_support_bot` multivariate feature per SPEC §3:
control value `{"reins":1,"variant":"control","model":"acme/cloud-large","prompt":"support_bot@1",…}`
(`control` is Flagsmith's reserved variant key), an option with **key `candidate`** holding the
lean JSON at **weight 0**, tagged `ai-config`, and pins the Development environment weight to 0.

**Safety rules:** it refuses to touch any environment not named `Development` unless you pass
`--env <name>` explicitly; it never flips `enabled` on an existing feature state; and it never
resets a non-zero candidate weight (it logs "leaving weights alone" instead). Known Flagsmith
2.295.2 quirks it works around: option keys are ignored in the feature-create body, mv-option
PATCH 500s (uses PUT), feature-state weight updates require the nested value `id`s, and
`initial_value` is create-time only.

## The guardrail demo, end to end

1. `setup-flags` (above) — flag live, candidate at 0%.
2. `simulate --users 30 --rps 5 --minutes 10` — traffic flows 100% control, score ≈ 1.0.
3. In the **Reins console** (control service, `apps/control`), start a rollout of `candidate` to 5%.
4. Watch the simulator summary: `candidate` rows appear with score ≈ 0.05, lower cost,
   **zero errors**.
5. Within a guard-loop window, the guard sees `candidate mean score < control − 0.10`, sets the
   candidate weight back to 0 via the Admin API, and writes an audit entry. No human touched a
   deploy; no exception was ever thrown.

## Live LLM mode (optional)

Point at any OpenAI-compatible chat-completions endpoint (no vendor SDK, plain `fetch`):

```powershell
$env:LLM_MODE="live"; $env:LLM_BASE_URL="https://api.openai.com/v1"; $env:LLM_API_KEY="sk-..."
# optional: LLM_TIMEOUT_MS (default 30000), JUDGE_MODEL
# map the fictional model ids to real ones:
$env:SUPPORT_BOT_CONTROL_MODEL="gpt-4o"; $env:SUPPORT_BOT_CANDIDATE_MODEL="gpt-4o-mini"
# teach the cost metric your provider's prices, USD per million tokens [input, output]:
$env:LLM_PRICES='{"gpt-4o":[2.5,10],"gpt-4o-mini":[0.15,0.6]}'
```

In live mode the judge is an LLM-as-judge returning strict JSON `{score, reason}`; unparseable
responses score `null` and no quality metric is sent (better no signal than a wrong one). The
judge model resolves as `JUDGE_MODEL` → the model of the AI config being judged; if the judge
fails repeatedly it logs one clear error instead of silently returning nulls.

The bot times the LLM call itself and passes it as `run.end({ latencyMs })`, so the judge's
round-trip never counts towards the latency guardrail, in Flagsmith events or in the Reins
collector.

## Langfuse (self-hosted prompt store + tracing)

Flagsmith decides **which** prompt version and model each identity gets; Langfuse stores the
prompt **text** and receives a trace of every run. Set the keys and both light up:

| Variable | Effect |
|---|---|
| `LANGFUSE_BASE_URL` / `LANGFUSE_PUBLIC_KEY` / `LANGFUSE_SECRET_KEY` | Every `run.end()` posts one OTLP generation (`/api/public/otel/v1/traces`) tagged `ai_support_bot` and `variant:<key>`, with model, tokens, cost, latency and error status; a judged run also posts a NUMERIC `quality` score. |
| `PROMPT_STORE=langfuse` (default `git`) | Prompts are fetched from Langfuse **by version** (`support_bot@1` → version 1) via `chainPrompts(langfusePrompts(…), gitPrompts(…))` — Langfuse first, the git files in `prompts/` as automatic fallback. Traced generations then link to the exact Langfuse prompt version. |

```powershell
$env:PROMPT_STORE="langfuse"; pnpm --filter support-bot-example simulate -- --users 20 --rps 5 --minutes 1
# prompt store = langfuse (versions from Langfuse, git fallback)  ← printed once at startup
```

**Privacy:** raw identities never leave the process (Langfuse `user.id` is the SHA-256 identity
hash), and raw prompt/answer texts are **not** captured — the SDK's `captureIO` is off by
default; traces carry metadata (variant, prompt ref, source, costs) only.

`--offline` (or missing keys) disables both tracing and the Langfuse prompt store with a
printed note; nothing fails.

## Scripts

| Script | Purpose |
|---|---|
| `chat` | interactive CLI chat with the bot (`--offline`, `--force-variant`) |
| `simulate` | traffic simulator with live per-variant summary (`--offline`, `--force-variant`); Ctrl+C/Ctrl+Break/SIGTERM flush and exit cleanly; invalid numeric args exit 2 |
| `setup-flags` | idempotent Flagsmith setup via the Admin API (`--env <name>`, `--offline`); exits 0 with guidance when env is missing |
| `test` | vitest (builds the SDK first via `pretest`) |
| `typecheck` | `tsc --noEmit` |

All scripts load repo-root `.env.local` via Node's `--env-file-if-exists`. Secrets are never printed.
