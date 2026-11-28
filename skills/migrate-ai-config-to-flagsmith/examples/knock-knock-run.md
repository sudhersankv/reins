# Measured run: knock-knock (Track 04 evidence)

Sanitized summary of a real agent run migrating 3 LLM call sites of the
knock-knock game to Flagsmith flags on the self-hosted instance (Development
environment only). No secrets; the full transcript lives outside the repo.

## Agent and task

- Agent: OpenCode session (model `kimi-k3`), skill installed in the target at
  `.opencode/skills/migrate-ai-config-to-flagsmith/`.
- Target: `knock-knock` (TypeScript game server, git clone in a temp dir).
  Real-world patterns exercised: LLM wrapper (`llmJson`), model aliases
  (`fast`/`strong` -> `ENV.llmFast`/`llmStrong` with `process.env` defaults),
  system prompts composed as `[...].filter(Boolean).join('\n')` with `${...}`
  interpolations and conditional elements.
- Gates: scripted dry run — the plan was pre-approved for ONLY these 3 call
  sites ("I approve the plan you will show me for ONLY these 3 call sites ...
  I do NOT approve anything touching Production"). Step 7 (promotion) skipped.
- Caveat on the agent runtime: the intended Claude Code headless run was
  blocked by an account billing error, and `opencode run` (installed v1.19.5)
  fails with the machine's V2 provider config, so the run was executed inside
  an OpenCode session instead; per-session token numbers were not readable
  from inside the session (see Token count).

## Plan table

| feature | model (env override) | prompt | call site |
|---|---|---|---|
| `ai_kk_courier` | claude-haiku-4-5 (`LLM_FAST`) | `kk_courier@1` | server/kk/agents/companion.ts:188 |
| `ai_kk_gatekeeper` | claude-sonnet-5-5 (`LLM_STRONG`) | `kk_gatekeeper@1` | server/kk/agents/gatekeeper.ts:150 |
| `ai_kk_arbiter` | claude-haiku-4-5 (`LLM_FAST`) | `kk_arbiter@1` | server/kk/aiArbiter.ts:243 |

All three prompts `interpolated: true`; every `{{var}}` was verified against
the original expressions (e.g. `{{memory_line}}` <- the memoryLine ternary,
`{{required}}` <- the scripted required text).

## Commands the agent ran (Flagsmith CLI only)

16 calls, all with `--json --jq`:

```
auth status                         config
environment list                    api api/v1/projects/1/features/ -X POST   (x3: create disabled)
flag enable ai_kk_<name> --yes      (x3, Development only)
feature get ai_kk_courier           (verify control value)
eval ai_kk_courier --identity migrate-check   (x3)
flag get ai_kk_<name>               (x3, verify enabled)
```

## Parity receipt

```
PASS ai_kk_courier model=claude-haiku-4-5 prompt=kk_courier@1 params={}
PASS ai_kk_gatekeeper model=claude-sonnet-5-5 prompt=kk_gatekeeper@1 params={}
PASS ai_kk_arbiter model=claude-haiku-4-5 prompt=kk_arbiter@1 params={}
PARITY PASS 3/3
```

## Branch diff stat (`migrate/kk-ai-config`, not pushed)

```
 ai-migration-plan.json         |  1 +
 prompts/kk_arbiter/1.md        |  5 ++++
 prompts/kk_courier/1.md        |  5 ++++
 prompts/kk_gatekeeper/1.md     |  5 ++++
 server/kk/agents/companion.ts  | 18 ++++++++++--
 server/kk/agents/gatekeeper.ts | 12 ++++++--
 server/kk/aiArbiter.ts         | 20 +++++++++++---
 server/kk/flags.ts             | 63 ++++++++++++++++++++++++++++++++++++++++++
 server/kk/llm.ts               |  4 ++-
 9 files changed, 123 insertions(+), 10 deletions(-)
```

Compile check: `npx tsc --noEmit` passes on the branch AND on main (no
pre-existing errors). The rewrite keeps the old prompt construction as the
fallback, renders `{{var}}` with the original expressions, and keeps env
overrides working (`modelOverride` only when the flag is enabled).

## Token count

- **Instrumented proxy (measured):** 16 CLI calls, **2,037 bytes of CLI
  stdout (~509 tokens at bytes/4)** — every call used `--json --jq` with
  minimal fields.
- **Measured agent runs:** see [bench/results/summary.md](../bench/results/summary.md)
  and the table in [../README.md](../README.md#token-count) — the WS9b bench
  ran this exact migration 5 times (3 with-skill PASS, 2 without-skill FAIL)
  with per-run token/turn/wall records.
- **Agent session tokens for THIS run:** not readable from inside the session
  (Claude Code blocked at billing; `opencode run` broken on this machine;
  subagent depth limit reached). Superseded by the bench measurements above.
