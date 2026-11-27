# Flagsmith CLI cheatsheet — only what this skill uses

CLI v2. Global flags: `--json`, `--jq <expr>` (implies `--json`), `-e <sdk-key>`
(environment; env var `FLAGSMITH_ENVIRONMENT`), `-p <project>`,
`--api-url` / `FLAGSMITH_API_URL` (**bare host** — the CLI appends `/api/v1/`
itself; passing `.../api/v1` double-appends → 405), `--yes`, `--no-input`.
Context lives in `flagsmith.json` (written by `flagsmith init`).

> JSON field names verified against the CLI v2.0.0 source and the live
> self-hosted instance (Flagsmith 2.295.2).

## Preflight (read-only)

```sh
# auth status JSON: {apiUrl, kind, email?, organisations, credentialSource, expiresAt?}
flagsmith auth status --json --jq '{kind:.kind,credentialSource:.credentialSource,expiresAt:.expiresAt}'
# config JSON: each key is {value, name?, source} — camelCase keys
flagsmith config --json --jq '{apiUrl:.apiUrl.value,project:.project.value,environment:.environment.value}'
# environment list JSON: raw API objects [{id, name, api_key, project, ...}]
flagsmith environment list --json --jq '.[] | {name:.name,key:.api_key}'
# project id for the create path
flagsmith project list --json --jq '.[] | {name:.name,id:.id}'
```

## Create (feature exists project-wide, DISABLED; enable in dev only)

`plan-to-cli.mjs` writes one POST body per config
(`.flagsmith-migrate/create-ai_<key>.json`):

```json
{"name":"ai_<key>","description":"AI config <key> (from <file>)","initial_value":"<AIConfigValue JSON as a string>","default_enabled":false}
```

Then (works identically in sh, pwsh 7 and Windows PowerShell 5.1 — no quoting):

```sh
flagsmith api api/v1/projects/<project-id>/features/ -X POST --input .flagsmith-migrate/create-ai_<key>.json --json --jq '{name:.name,id:.id}'
flagsmith flag enable ai_<key> --yes      # FLAGSMITH_ENVIRONMENT=<dev key>
```

The control value is now the flag's default in **every** environment; the flag
is off everywhere except dev. A freshly migrated config has **no multivariate
options** — do not pass `multivariate_options` (their keys are silently ignored
at create time anyway) and do not use `feature variant add` here.

Alternative for sh only (inline value; mangled by Windows PowerShell 5.1):

```sh
flagsmith feature create ai_<key> --description "..." --value '<AIConfigValue JSON>' --json --jq '{name:.name,id:.id}'
```

## Verify / parity

```sh
# feature get JSON: {id, name, type, default_value, enabled, variants:[{id,value,weight,key}]}
flagsmith feature get ai_<key> --json --jq '{name:.name,default_value:.default_value}'
# flag get JSON: {feature, type, enabled, value, variants?, ...} — state in this environment
flagsmith flag get ai_<key> --json --jq '{enabled:.enabled,value:.value}'
# eval JSON for one feature: {name, enabled, value, reason?, variant?}
flagsmith eval ai_<key> --identity migrate-check --json --jq '{enabled:.enabled,value:.value,variant:.variant}' > ai_<key>.json
node scripts/parity.mjs ai-migration-plan.json .flagsmith-migrate/evals
```

`flagsmith eval ai_<key> --test` also fails the shell when the flag is
disabled — handy as a CI gate.

## Promote (production, after human approval)

```sh
flagsmith flag get ai_<key> -e <prod-key> --json --jq '{enabled:.enabled,value:.value}'
flagsmith flag enable ai_<key> -e <prod-key> --yes
# only if the value drifted from the plan (needs server >= 2.263.0):
flagsmith flag update ai_<key> --value '<AIConfigValue JSON>' --yes -e <prod-key>
```

## Rollback

```sh
flagsmith flag disable ai_<key> -e <env-key> --yes   # instant: code defaults take over
flagsmith feature delete ai_<key> --yes              # removes it from every environment
```

## Escapes for anything else

```sh
flagsmith api <path> [--sdk] [-F key=value] [--input body.json] [-X METHOD] --json --jq '<expr>'
flagsmith auth token        # print the active Admin API credential for curl — never log it
```
