# migrate-ai-config-to-flagsmith

An [Agent Skill](https://agentskills.io/specification) that takes a coding agent
through the **whole job** of moving hard-coded AI settings — system prompts,
model ids, `temperature`/`max_tokens` and friends — out of a codebase and into
[Flagsmith](https://flagsmith.com) feature flags, using **only the official
Flagsmith CLI** plus `git`, `gh` and Node. No SDK dependency.

What it does, end to end:

1. **Inventory** — `scripts/inventory.mjs` scans JS/TS/Python for model ids
   (`gpt-*`, `o1/o3/o4*`, `claude-*`, `gemini-*`, `llama*`, `mistral*`, `qwen*`,
   `deepseek*`, `kimi*`, `glm*`), system prompts and model params, groups them
   into one proposed AI config per call site, extracts prompts to
   `prompts/<key>/1.md`, and prints a **compact JSON plan** (never prompt text).
2. **Human approves the plan** (STOP gate).
3. **Create in dev** — `scripts/plan-to-cli.mjs` writes one `flagsmith api`
   POST body per config (feature disabled, control value = the AIConfigValue
   v1, no multivariate options; see `references/convention.md`) plus the exact
   commands to run, dev environment only, reviewable before anything runs.
4. **Rewrite the code** — constants become flag reads with the old values kept
   as defaults (`references/code-rewrite.md`).
5. **Parity check** — `scripts/parity.mjs` compares `flagsmith eval ... --json`
   output against the plan and exits non-zero unless every flag returns exactly
   the old values.
6. **Ship** — branch, commit, `gh pr create` with plan, parity receipt and the
   run's token count.
7. **Promote to production** — only after explicit human approval (STOP gate).

Safety model: dev first, parity before PR, production only on explicit approval,
and an instant kill switch (`flagsmith flag disable ai_<key>` → code defaults).

## Install

Copy this directory into your agent's skills path:

```sh
# Claude Code (project: .claude/skills/, user: ~/.claude/skills/)
cp -r migrate-ai-config-to-flagsmith ~/.claude/skills/

# OpenCode (project: .opencode/skills/, global: ~/.config/opencode/skills/)
cp -r migrate-ai-config-to-flagsmith ~/.config/opencode/skills/

# Codex (~/.codex/skills/)
cp -r migrate-ai-config-to-flagsmith ~/.codex/skills/
```

Prerequisites: Node.js 18+, [Flagsmith CLI v2](https://github.com/Flagsmith/flagsmith-cli),
`git`, and `gh` for the PR step. Self-hosted Flagsmith works via `--api-url` /
`FLAGSMITH_API_URL` (see the Self-hosted notes in `SKILL.md`).

## Try it on the fixture

```sh
cd examples/fixture-agent
node ../../scripts/inventory.mjs . --write --out ai-migration-plan.json
cat ai-migration-plan.json   # 2 configs: ai_triage (gpt-4o-mini), ai_answer (claude-haiku-4-5)
node ../../scripts/plan-to-cli.mjs ai-migration-plan.json
```

`examples/fixture-wrapper/` mirrors a real-world setup (LLM wrapper, model
aliases with env defaults, composed `[...].join('\n')` prompts) — the
inventory resolves it to 2 configs with `model_source` and `interpolated`
prompts, 0 skipped. `examples/knock-knock-run.md` is the measured run on the
real codebase it was modelled on.

## Tests

```sh
node --test "test/*.test.mjs"
```

## Demo transcript

A full run on a real codebase, the Three.js game knock-knock (LLM wrapper functions, model aliases resolved through
env defaults, prompts composed from template arrays), against a live self-hosted Flagsmith:

- Run summary (plan table, CLI commands, parity receipt, diff stat): [examples/knock-knock-run.md](examples/knock-knock-run.md)
- The resulting pull request: [sudhersankv/knock-knock#1](https://github.com/sudhersankv/knock-knock/pull/1)
  (3 call sites, 9 files, `PARITY PASS 3/3`, `tsc --noEmit` clean, Production untouched)

## Token count

**Measured agent runs (WS9b bench, 2026-11-28):** reproducible harness
[`bench/run-agent.mjs`](bench/run-agent.mjs) — a minimal tool-calling agent
loop, same 3-call-site knock-knock migration, run with vs without the skill,
success checked by the harness (valid flags, live parity, branch, `tsc
--noEmit`). Model `claude-sonnet-5-5` (with recorded fallbacks), gateway
heavily rate-limited (retries recorded; wall time shown with/without backoff).

| mode | runs | success | median turns | median total tokens | median completion tokens | median wall (w/o backoff) |
|---|---|---|---|---|---|---|
| **with-skill (WS9b, before scripts)** | 3 | **3/3 PASS** | 45 | 1,415,786 | 45,382 | 491s (416s) |
| **with-skill (WS9c, scripted happy path)** | 3 | **3/3 PASS** | 43 | 790,892 | 11,808 | 189s (169s) |
| **with-skill, fixture-agent (small job)** | 2 | **2/2 PASS** | 15.5 | 115,004 | 3,013 | 52s |
| **without-skill (baseline)** | 2 | **0/2 PASS** | 34 | 914,478 | 53,023 | 5,877s (5,839s) |

WS9c moved the mechanical work into `scripts/apply-dev.mjs` (create+enable+
parity in one call), `scripts/rewrite-hints.mjs --apply` (exact rewrites from
the plan) and `scripts/preflight.mjs`, and tightened SKILL.md to an 8-command
happy path with explicit "trust the scripts" rules. Effect on the same
knock-knock job: **completion tokens −74%** (45,382 → 11,808), **total tokens
−44%**, wall −61%, success unchanged at 3/3. The best WS9c run: 32 turns,
363k total, 9k completion. What dominates the remaining cost: the ~60-turn
tail (one run per round wanders into extra verification loops on the messy
codebase — variance, not the happy path), and prompt-token growth from
resent history (cached-prompt tokens already reach 82–155k/run).

Full rows: [bench/results/summary.md](bench/results/summary.md) (per-run JSON
next to it). Honest notes: the baseline's cheap run (492k tokens) did almost
nothing (a ±4-line diff, invalid flags, broken `tsc`, empty branch); its other
run committed the code rewrite but never created the Flagsmith features and
was then infra-killed by the rate-limited gateway. With-skill runs spend more
prompt tokens (SKILL.md body + inventory/parity tooling output) but pass all
four harness checks every time. One recorded infra retry (DNS blip, turn 1).

**Scripted dry run (proxy), 2026-11-27, self-hosted Flagsmith 2.295.2, CLI v2:
14 CLI calls, 1,863 bytes of CLI stdout ≈ 466 tokens (bytes/4).** Full flow:
4 preflight reads, 2 `api -X POST` creates, 2 `flag enable`, 2 `feature get`
verifications, 2 `eval` parity reads, 2 `feature delete` cleanup. Every call
used `--json --jq` with minimal fields; the parity receipt itself added 238
bytes (`PARITY PASS 2/2`). This is the CLI-output floor for 2 configs; the real
agent token count (below) additionally includes plan/inventory output and the
agent's own reasoning.

<!-- TODO(demo): fill in after the recorded demo run, e.g. "demo run: 41,230
tokens (input + cache-read + output), Claude Code, claude-sonnet-4-5". -->

**Real messy codebase (knock-knock), 2026-11-27, Development env:** 3 call
sites (wrapper + aliases + composed prompts) migrated end-to-end — **16 CLI
calls, 2,037 bytes of CLI stdout (~509 tokens, bytes/4)** — PARITY PASS 3/3,
branch typechecks clean. Full evidence:
[examples/knock-knock-run.md](examples/knock-knock-run.md). Agent session
token count pending from the parent session (see that file for why).

**How to measure (Track 04 judging criterion):**

1. Run the whole skill in one fresh agent session against
   `examples/fixture-agent`, from step 0 (preflight) to step 6 (PR opened) —
   nothing before, nothing after.
2. Read the session's total token usage from your client's own counter:
   - Claude Code: `/cost` (or `/context`) at the end of the session.
   - OpenCode: the token totals shown per session, or
     `opencode session export` / the TUI's session stats.
   - Codex: the session's usage summary.
3. Record **total tokens (input + cache-read + output), the client, and the
   model** in the PR body (step 6) and replace the placeholder above.

What keeps the count low: every CLI call uses `--json --jq` with minimal
fields, `inventory.mjs` never prints prompt text (only `chars` + `sha256_8`),
`--out` keeps the plan and generated script out of the transcript, and the
plan file is the single source of truth (no re-scanning, no re-eval).
