# reins

Runtime control for AI agents on self-hosted, open-source [Flagsmith](https://flagsmith.com).
Models, prompts and parameters become Flagsmith multivariate flags; experiments are decided by
Flagsmith Experimentation; run metrics (quality, cost, latency, errors) flow back as events and to
the Reins control service for guardrail-checked rollouts.

## Install

```bash
npm install reins
```

Requires Node 22+. Server-side only. Works against a self-hosted Flagsmith (or Flagsmith Cloud).

## Quickstart

```ts
import { createReins, gitPrompts } from "reins";

const reins = createReins({
  flagsmith: {
    environmentKey: process.env.FLAGSMITH_SERVER_KEY!,
    apiUrl: "https://reins-flagsmith.fly.dev/api/v1/",
    eventsUrl: "https://reins-flagsmith.fly.dev/api/",   // self-hosted Flagsmith-database warehouse
  },
  prompts: gitPrompts({ dir: "./prompts" }),             // files: prompts/<name>/<version>.md
  defaults: {
    support_bot: { model: "anthropic/claude-haiku-4-5", prompt: "support_bot@1", params: { temperature: 0.3 } },
  },
  collector: { url: "https://reins-control.fly.dev", apiKey: process.env.REINS_COLLECTOR_KEY },  // optional
  langfuse: { publicKey, secretKey, baseUrl },          // optional (reserved; use onRun today)
  sessionTtlMs: 30 * 60_000,
  logger: console,
});

const cfg = await reins.get("support_bot", { identity: "user_42", sessionId: "conv_9", traits: { plan: "pro" } });
// cfg = {
//   key: "support_bot", feature: "ai_support_bot", variant: "baseline",
//   model, params, prompt: { ref: "support_bot@1", text, render(vars) },
//   source: "flagsmith" | "default", inExperiment: boolean, runId
// }

const run = cfg.startRun();          // starts the latency timer
// ... call the LLM with cfg.model / cfg.prompt.render({...}) / cfg.params ...
await run.end({ inputTokens: 812, outputTokens: 140, costUsd: 0.0004, error: false, score: 0.86 });

await reins.feedback(cfg, "thumbs_up", 1);   // later user feedback as an event
await reins.flush();                         // before process exit (or close())
```

## Flag convention

One Flagsmith feature per AI config, named `ai_<config_key>` (e.g. `ai_support_bot`), of type
**multivariate**. The control value and every multivariate option are JSON strings:

```json
{
  "reins": 1,
  "variant": "baseline",
  "model": "anthropic/claude-haiku-4-5",
  "prompt": "support_bot@1",
  "params": { "temperature": 0.3, "max_tokens": 400 }
}
```

- `reins` — schema version, must be `1`.
- `variant` — must equal the multivariate option `key` (Experimentation attributes exposures by key).
- `prompt` — a prompt ref `name@version`. Prompt **text** never lives in the flag; it lives in the
  prompt store (git files by default, Langfuse pluggable later).
- Flag **disabled** → code defaults. Invalid JSON/schema → code defaults + a warning. Never throws.

## Failure behaviour

| What fails | What happens |
|---|---|
| Flagsmith unreachable / error | `get()` returns `defaults[key]` with `source: "default"`, logs a warning |
| Flag disabled | Code defaults (this is the kill switch) |
| Invalid JSON or schema in the flag value | Code defaults + warning |
| Prompt file for the **flag** value missing | Code defaults + warning |
| Prompt file for the **default** missing | Throws `PromptNotFoundError` (programmer error) |
| Unknown config key | Throws `ReinsError` (programmer error) |
| Flagsmith events API down | Events buffered (capped), retried with backoff, **kept for the next flush** while the API looks unavailable |
| Events API rejects the batch (other 4xx) | That batch is dropped and logged; flushing continues |
| Events API refuses the key (401/403) | Logged once, events no longer sent |
| Collector down / refuses key | Same policy: retry, keep-on-unavailable, drop on rejection, latch on 401/403 |
| Buffer full (default 1 000 items) | Oldest item dropped with a rate-limited warning (or a flush is triggered) |
| `onRun` / Langfuse hook throws | Logged, swallowed |

Nothing network-related ever throws into your application. LLM calls keep working when every
remote service is down.

## Sticky sessions

With a `sessionId`, the resolved config for `(key, identity, sessionId)` is cached for
`sessionTtlMs` (sliding window, LRU-bounded at 10 000 entries by default), so a conversation never
switches variant mid-way when rollout weights change. Without a `sessionId` there is no caching
beyond Flagsmith's deterministic identity hashing. Set `sessionTtlMs: 0` to disable.

## Events emitted

All Flagsmith events are named `<feature>__<metric>` and carry the identity so Experimentation can
join them to exposures:

| Event | When | Value |
|---|---|---|
| `$flag_exposure` | every `get()` while the identity is enrolled in an experiment (the point of use) | multivariate option key, `experiment_id` in metadata |
| `ai_<key>__latency_ms` | every `run.end()` | measured latency, ms |
| `ai_<key>__quality` | `run.end({ score })` | score 0..1 |
| `ai_<key>__cost_usd` | `run.end({ costUsd })` | cost in USD |
| `ai_<key>__error` | `run.end({ error: true })` | occurrence (no value) |
| `ai_<key>__<name>` | `reins.feedback(cfg, name, value)` | your numeric value |

Every `run.end()` also sends one `RunRecord` to the collector (when configured):
`POST {collector.url}/v1/runs`, `Authorization: Bearer <apiKey>`, body `{ runs: RunRecord[] }`.
The identity is SHA-256 hashed client-side (`identity_hash`); the raw identity never leaves your
process. The `RunRecord` type is exported from `reins` and `reins/wire` for the control service.

Events and collector records are buffered and flushed every `flushIntervalMs` (default 5 s, timer
unref'd) and by `reins.flush()` / `reins.close()`. Buffers are capped (default 1 000 items,
oldest dropped with a rate-limited warning), identical exposures are deduplicated within a flush
window, and POSTs are split into batches of at most 500 items / ~1.5 MiB so they always fit the
events API's 2 MiB limit. `reins.close(timeoutMs)` (default 5 s) aborts a hung final flush instead
of blocking shutdown.

### `events: "sdk" | "http"`

The official Flagsmith Node SDK has a known issue on self-hosted instances
([flagsmith-nodejs-client#332](https://github.com/Flagsmith/flagsmith-nodejs-client/issues/332)):
without an explicit events URL it sends events to Flagsmith Cloud. Reins defaults to
`events: "http"`, which posts directly to `${eventsUrl}v1/events` using the exact payload format
and headers of the official SDK. `events: "sdk"` uses the official SDK pipeline with
`eventsApiUrl` pinned to your `eventsUrl` instead. Both are covered by tests that assert events
never leave for `flagsmith.com`.

## API reference

### `createReins(config): Reins`

| Option | Default | Notes |
|---|---|---|
| `flagsmith.environmentKey` | — | required; client-side or server-side environment key |
| `flagsmith.apiUrl` | Flagsmith cloud edge | set to your self-hosted instance |
| `flagsmith.eventsUrl` | `apiUrl` minus trailing `v1/` | events land on `{eventsUrl}v1/events` |
| `flagsmith.fetch` | global `fetch` | custom fetch (testing, proxies) |
| `prompts` | `gitPrompts({ dir: "./prompts" })` | any `PromptStore` |
| `defaults` | — | required, per-key `{ model, prompt, params? }` |
| `collector` | none | `{ url, apiKey?, fetch? }` |
| `events` | `"http"` | `"sdk"` to use the official SDK pipeline |
| `environment` | `"development"` | written to collector records |
| `sessionTtlMs` | `30 * 60_000` | sliding sticky-session TTL; `0` disables |
| `sessionCacheSize` | `10_000` | LRU bound |
| `flushIntervalMs` | `5_000` | buffer flush period (timer unref'd) |
| `maxRetries` | `3` | attempts per batch before keep/drop |
| `maxBuffer` | `1_000` | max buffered items per sink; oldest dropped past this |
| `strictRender` | `NODE_ENV !== "production"` | throw on missing `{{vars}}` |
| `onRun` | none | `(record: RunRecord, cfg) => void` hook (Langfuse adapter seam) |
| `langfuse` | — | **reserved, currently a no-op** (logs once); use `onRun` to tag traces today |
| `logger` | `console` | any `{ debug, info, warn, error }` |
| `flagSource`, `eventSink` | Flagsmith backend | advanced: inject alternative backends |

### `reins.get(key, ctx): Promise<AIConfig>`

Evaluates `ai_<key>` for `ctx.identity` (+ `ctx.traits`), validates the value, resolves the
prompt, records the experiment exposure at this point of use, and returns the config. See failure
table for fallbacks. `cfg.startRun()` returns `{ runId, end(result) }`; the first run on a config
uses `cfg.runId`, later runs on the same config get fresh ids.

### `reins.feedback(cfg, name, value): Promise<void>`

Emits `ai_<key>__<name>` with the numeric value, attributed to the identity from `get()`.

### `reins.flush(): Promise<void>` · `reins.close(timeoutMs?): Promise<void>`

`flush()` drains all buffers. `close()` additionally stops timers and the Flagsmith client; call it
once at shutdown.

### `gitPrompts({ dir }): PromptStore`

Reads `prompts/<name>/<version>.md` for a ref `name@version`, caching contents. Path-unsafe refs
(traversal, separators) are rejected. A `PromptStore` interface is exported for custom stores
(Langfuse adapter plugs in here later).

### `cfg.prompt.render(vars)`

Replaces `{{variable}}` placeholders. Missing variables throw when `strictRender` is on (default
outside production), and render as empty strings otherwise.

## Development

```bash
pnpm install
pnpm --filter reins typecheck
pnpm --filter reins test
pnpm --filter reins build
```
