---
name: migrate-ai-config-to-flagsmith
description: Migrate hard-coded AI/LLM settings (system prompts, model ids, temperature, max_tokens and other model params) out of a codebase and into Flagsmith feature flags, using only the official Flagsmith CLI plus git and gh. Use when a repo contains a hardcoded prompt, hard-coded model id or LLM config, when asked to move prompts or models to Flagsmith, add remote config for AI agents or an LLM call site, put AI settings behind a feature flag, or migrate AI config to Flagsmith in a dev-first, human-approved workflow with parity verification.
license: Apache-2.0
compatibility: Requires Node.js 18+, Flagsmith CLI v2, git, and gh (PR step only). Targets Flagsmith Cloud or self-hosted Flagsmith (--api-url / FLAGSMITH_API_URL).
metadata:
  author: reins
  version: "1.1"
---

# Migrate AI config to Flagsmith

Move hard-coded AI settings (system prompts, model ids, model params) into
Flagsmith flags, one feature `ai_<key>` per LLM call site, without changing
runtime behaviour. Features are created **disabled**, enabled in dev
only, parity-checked before any PR, and production changes need explicit human
approval.

Read [references/convention.md](references/convention.md) before step 3 — it
defines the `ai_<key>` naming and the AIConfigValue v1 JSON every flag value
must match. Keep [references/cli-cheatsheet.md](references/cli-cheatsheet.md)
at hand for the exact `--jq` filters.

## 0. Preflight (read-only)

```sh
flagsmith auth status --json --jq '{kind:.kind,credentialSource:.credentialSource,expiresAt:.expiresAt}'
flagsmith config --json --jq '{apiUrl:.apiUrl.value,project:.project.value,environment:.environment.value}'
flagsmith environment list --json --jq '.[] | {name:.name,key:.api_key}'
flagsmith project list --json --jq '.[] | {name:.name,id:.id}'
```

Confirm: authenticated, correct instance and project, the **project id**, and
the **dev** environment's client-side SDK key. Export the key as
`FLAGSMITH_ENVIRONMENT` (never paste it into files). Anything fails → see
Troubleshooting below. Do not touch production until step 7.

## 1. Inventory

```sh
node scripts/inventory.mjs . --write --out ai-migration-plan.json
```

Scans JS/TS/Python for model ids, system prompts and model params — including
LLM wrapper functions and their call sites (model aliases resolved to their
env-default ids, composed `[...].join('\n')` prompts templated) — groups them
into one proposed AI config per call site, writes prompt texts to
`prompts/<key>/1.md` and writes a compact JSON plan (never the prompt text) to
`--out` (shell `>` would write UTF-16 on Windows PowerShell 5.1). Nothing
remote has changed. Undo: delete `prompts/` and the plan file.

**Complete the plan (only if needed).** If the plan's `skipped` or
`unresolved` lists are non-empty and any of those call sites are in scope,
fill them in by hand: read ONLY the listed `file:line` with tight context
(`rg -n -C 8 '<pattern>' <file>` — never whole files), edit the plan JSON
(move the entry to `configs` with a key, model, params and prompt ref), and
write the prompt file yourself. Leave out-of-scope entries listed for the
human.

## 2. STOP — approve the plan

Read `ai-migration-plan.json` and show the human:
- a table (≤15 rows: feature, model, params, prompt ref, file:line) of `configs`;
- the `skipped`/`unresolved` lists (call sites the scanner could not fill —
  SPEC requires both a model and a prompt, so **no flag is created for them**;
  ask whether to migrate any of them by hand);
- for every prompt marked `"interpolated": true`: the `vars` mapping
  (placeholder → original expression). **The human must confirm each mapping
  is correct before continuing** — the prompt files already contain the
  `{{var}}` placeholders, and a wrong mapping is a silent behaviour change;
- for every config with `model_source`: the env var stays authoritative as an
  override (the rewrite keeps `process.env.<ENV> || <flag value>`).

The human may edit the plan file (keys, models, params, vars). **Do not
continue until the human approves the plan in words.**

## 3. Create in dev

```sh
node scripts/plan-to-cli.mjs ai-migration-plan.json --project <project-id> --out create-dev-flags.sh
```

Show the script to the human, then run it. Per config it does exactly two
things (bodies written to `.flagsmith-migrate/create-ai_<key>.json`):

```sh
flagsmith api api/v1/projects/<project-id>/features/ -X POST --input .flagsmith-migrate/create-ai_<key>.json --json --jq '{name:.name,id:.id}'
flagsmith flag enable ai_<key> --yes
```

The `api --input` path needs no shell quoting, so the script runs identically
in sh, pwsh 7 and Windows PowerShell 5.1. Safety facts, verified against the
CLI source and a live instance: the feature is **project-scoped and created
disabled** with the migrated config as its control value (`"variant":
"control"`, no multivariate options) — the create changes no runtime state
anywhere; the value becomes the flag's default in every environment, prod
included (so prod returns the right config the moment it is enabled in step 7).
Only `flag enable` changes runtime state, and only in the environment
`FLAGSMITH_ENVIRONMENT` points at — confirm that is dev
(`flagsmith config --json --jq '.environment.value'`) before running.
Verify what was created:

```sh
flagsmith feature get ai_<key> --json --jq '{name:.name,default_value:.default_value}'
flagsmith flag get ai_<key> --json --jq '{enabled:.enabled,value:.value}'
```

## 4. Rewrite the code

Follow [references/code-rewrite.md](references/code-rewrite.md). Rules:
replace each constant with a flag read of `ai_<key>`; keep the old values in
code as defaults; flag disabled or value invalid → defaults, never throw;
prompt text loads from `prompts/<key>/<version>.md` and any `{{var}}`
placeholders are rendered with the mapping confirmed in step 2. If the repo
already uses the Reins SDK, use `reins.get(key)`.

## 5. Verify parity

Repeat the eval per config in the plan (shown for `ai_<key>`), then check all:

```sh
flagsmith eval ai_<key> --identity migrate-check --json --jq '{enabled:.enabled,value:.value,variant:.variant}' > .flagsmith-migrate/evals/ai_<key>.json
node scripts/parity.mjs ai-migration-plan.json .flagsmith-migrate/evals
```

`parity.mjs` proves each flag is enabled and returns exactly the old values
(model, prompt ref, params, variant `control`) and exits non-zero otherwise.
It tolerates UTF-16 eval files, so PowerShell `>` is safe here. **Do not
continue on PARITY FAIL** — fix the flag value or the plan and re-run. Keep
the receipt for the PR.

## 6. Ship

```sh
git checkout -b migrate/ai-config-to-flagsmith
git add prompts/ ai-migration-plan.json <changed source files>
git commit -m "Migrate AI config to Flagsmith flags (ai_*)"
gh pr create --title "Migrate AI config to Flagsmith" --body <plan table + parity receipt + token count>
```

Do NOT commit `create-dev-flags.sh` or `.flagsmith-migrate/`.

## 7. STOP — promote to production

**Explicit human approval required.** Per config:

```sh
flagsmith flag get ai_<key> -e <prod-key> --json --jq '{enabled:.enabled,value:.value}'
flagsmith flag enable ai_<key> -e <prod-key> --yes
```

The create-time value is already the project-wide default, so `flag get`
should show the expected value with `enabled:false`. If it shows anything
else, STOP — someone changed it; reconcile before enabling. If the value
drifted, re-assert it with
`flagsmith flag update ai_<key> --value '<AIConfigValue JSON>' --yes -e <prod-key>`
(needs Flagsmith ≥ 2.263.0). Then re-run step 5 against prod
(`-e <prod-key>` on the eval). **The prod parity check is mandatory** — it is
the last proof that prod behaviour is unchanged.

## Rollback

- **Runtime (instant, safest):** `flagsmith flag disable ai_<key> -e <env-key> --yes`
  → code defaults take over. This is the kill switch; rehearse it first.
- **Remove the flags:** `flagsmith feature delete ai_<key> --yes` (deletes in
  every environment — needs the same human approval as step 7 for prod).
- **Code and prompts:** before merge, `git reset --hard` + delete `prompts/`;
  after merge, `git revert <merge-commit>` and disable the flags as above.

## Troubleshooting

- `flagsmith: command not found` → install: `brew install Flagsmith/tap/flagsmith`,
  `npm i -g @flagsmith/cli`, or `irm https://raw.githubusercontent.com/Flagsmith/flagsmith-cli/main/install.ps1 | iex`
  (Windows). Re-run preflight.
- Not authenticated → `flagsmith login` (browser OAuth) or set
  `FLAGSMITH_API_KEY` (organisation API key). Never print or commit tokens.
- Wrong project/env → `flagsmith init` to rebind the directory.
- 409 on create → the feature may already exist: `flagsmith feature get ai_<key>`
  and either adopt it (verify its value matches the plan) or pick a new key.

## Self-hosted notes

Point every command at your instance with `--api-url` or `FLAGSMITH_API_URL`,
and `--sdk-api-url` for `eval` if the SDK origin differs. Static keys are
host-scoped env vars: `https://flagsmith.example.com:8000` →
`FLAGSMITH_API_KEY_flagsmith__example_com_8000` (`-` → `__`, `.` and `:` → `_`).
Changing flags (`flag enable|disable|update`) requires server 2.263.0+.

## Token discipline (measured)

Every `flagsmith` call uses `--json --jq` and fetches only the fields needed —
never dump `flag list`, `feature get` without `--jq`, or `environment document`.
The plan file is the single source of truth; do not re-scan. `inventory.mjs`
prints only `chars` + `sha256_8` for prompts, never the text, and `--out`
keeps the plan out of the transcript. **Record the token count of the whole
run (start → PR opened) and include it in the PR body** — it is part of this
skill's evaluation.
