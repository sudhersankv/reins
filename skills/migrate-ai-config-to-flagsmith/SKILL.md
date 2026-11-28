---
name: migrate-ai-config-to-flagsmith
description: Migrate hard-coded AI/LLM settings (system prompts, model ids, temperature, max_tokens and other model params) out of a codebase and into Flagsmith feature flags, using only the official Flagsmith CLI plus git and gh. Use when a repo contains a hardcoded prompt, hard-coded model id or LLM config, when asked to move prompts or models to Flagsmith, add remote config for AI agents or an LLM call site, put AI settings behind a feature flag, or migrate AI config to Flagsmith in a dev-first, human-approved workflow with parity verification.
license: Apache-2.0
compatibility: Requires Node.js 18+, Flagsmith CLI v2, git, and gh (PR step only). Targets Flagsmith Cloud or self-hosted Flagsmith (--api-url / FLAGSMITH_API_URL).
metadata:
  author: reins
  version: "2.0"
---

# Migrate AI config to Flagsmith

One feature `ai_<key>` per LLM call site; control value = AIConfigValue v1
([references/convention.md](references/convention.md)), prompt text in
`prompts/<key>/<v>.md` (never in the flag). Features are created **disabled**,
enabled in dev only, parity-checked, and production needs explicit approval.

**Context rules (token discipline — a judging criterion):**
- Never cat whole files. Read only ranges from `rewrite-hints` output, or
  `rg -n -C 8 '<pattern>' <file>`.
- **The scripts do the mechanical work — trust them.** `rewrite-hints --apply`
  output IS the rewrite: do NOT hand-write the helper, do NOT re-implement its
  edits, do NOT read files "to understand them first". Hand-edit ONLY lines it
  prints as `LEFTOVER:`.
- Never re-run inventory or list features/dump environment documents. The plan
  file is the source of truth.
- Every `flagsmith` call uses `--json --jq` with minimal fields.
- Do not commit `create-dev-flags.sh`, `.flagsmith-migrate/`, `evals/`.

## Happy path (8 commands)

```sh
node scripts/preflight.mjs                                             # 0: auth/project/env in one line
node scripts/inventory.mjs . --write --out ai-migration-plan.json      # 1: scan + plan + prompts/
# 2: STOP — show the plan table, wait for approval (below)
node scripts/apply-dev.mjs ai-migration-plan.json --project <id>       # 3: create disabled + enable dev + PARITY PASS
node scripts/rewrite-hints.mjs ai-migration-plan.json --apply          # 4: ACCEPT its edits; hand-edit only LEFTOVER lines
npx tsc --noEmit                                                       # 5: or the repo's own build/typecheck
git checkout -b migrate/ai-config-to-flagsmith && git add prompts/ ai-migration-plan.json <changed files> && git commit
gh pr create --title "Migrate AI config to Flagsmith" --body <plan + parity receipt + token count>   # 6: PRINT, run only if asked
```

## Gates (never skip)

**STOP at step 2 — approve the plan.** Show a ≤15-row table (feature, model,
params, prompt ref, file:line) plus: the `skipped`/`unresolved` lists (no flag
is created for those — SPEC needs both a model and a prompt); every
`interpolated` prompt's `vars` mapping (placeholder → original expression);
every `model_source` env override. If `skipped`/`unresolved` entries are in
scope, hand-fill them first: read ONLY the listed `file:line` with
`rg -n -C 8` and edit the plan JSON + write the prompt file. **Wait for
explicit approval in words.**

**STOP at step 7 — promote to production.** Explicit human approval. Per
config: `flagsmith flag get ai_<key> -e <prod-key> --json --jq '{enabled:.enabled,value:.value}'`
(must show the expected value, disabled), then
`flagsmith flag enable ai_<key> -e <prod-key> --yes`, then re-eval parity in
prod. If the value drifted: STOP and reconcile (never overwrite blindly).

## Rollback

- Runtime: `flagsmith flag disable ai_<key> -e <env-key> --yes` → code defaults
  take over (the kill switch — rehearse it).
- Flags: `flagsmith feature delete ai_<key> --yes` (all environments; prod
  needs the same approval).
- Code: unmerged → `git reset --hard` + delete `prompts/`; merged →
  `git revert <merge-commit>` + disable flags.

## Details (read on demand)

- Apply/create semantics, idempotency, inline-value alternative:
  [references/cli-cheatsheet.md](references/cli-cheatsheet.md)
- Rewrite shapes (direct call, wrapper alias, `{{var}}` rendering, env
  overrides, Reins SDK): [references/code-rewrite.md](references/code-rewrite.md)
- `scripts/inventory.mjs` finds models, prompts (incl. composed
  `[...].join()`), params, wrapper aliases; never prints prompt text.
- `scripts/apply-dev.mjs` is idempotent: an existing feature with a DIFFERENT
  value stops with an error — reconcile by hand.

## Troubleshooting

- `flagsmith: command not found` → `brew install Flagsmith/tap/flagsmith` /
  `irm https://raw.githubusercontent.com/Flagsmith/flagsmith-cli/main/install.ps1 | iex`
  (Windows) / `curl -fsSL https://get.flagsmith.com | sh`. Re-run preflight.
- Not authenticated → `flagsmith login`, or set the host-scoped
  `FLAGSMITH_API_KEY_<host>` (never print it). Self-hosted: `--api-url` /
  `FLAGSMITH_API_URL` = **bare host**; flag writes need server ≥ 2.263.0.
- Wrong project/env → `flagsmith init`.

**Record the token count of the whole run (start → PR) into the PR body.**
