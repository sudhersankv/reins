# reins-console

The Reins console: a React 19 + Vite + TypeScript single-page app served by the control
service at `/` (build output: `dist/`). It is the operator's instrument panel for rolling a
new prompt/model into an AI agent safely — live traffic split, guardrail verdict with the
exact numbers, one safe next action. API contract: `docs/control-api.md`. Design system:
`DESIGN.md`.

## Commands

```powershell
pnpm --filter reins-console dev         # vite dev on :5173
pnpm --filter reins-console build       # typecheck + bundle to dist/
pnpm --filter reins-console test        # vitest (56 tests)
pnpm --filter reins-console typecheck   # tsc --noEmit (strict)
```

## Running against a backend

- **Live control service (read-only demo):**
  ```powershell
  $env:VITE_API_ORIGIN="https://reins-control.fly.dev"; pnpm --filter reins-console dev
  ```
  Sign in with `REINS_ADMIN_TOKEN` (repo-root `.env.local`) and your name. `/api` is proxied.
- **Mock mode (no backend, scripted demo):** `$env:VITE_MOCK="1"; pnpm --filter reins-console dev`
  walks a scripted scenario — canary at 5% → candidate quality drops → guard breach → system
  rollback — with fixtures that follow `docs/control-api.md` exactly.
- **Build-time env:** `VITE_FLAGSMITH_URL` (default `https://reins-flagsmith.fly.dev`) feeds the
  "Open in Flagsmith" link.

## What's inside

| Area | File |
|---|---|
| Typed API client (Bearer + `X-Reins-Actor` on mutations, D4) | `src/api.ts` |
| Delta colouring rule (within / approaching / breached, mirrors the server guard) | `src/lib/guardrail.ts` |
| Legal actions per state + confirm copy (mirrors the rollout machine) | `src/lib/actions.ts` |
| Screens | `src/pages/` (Connect, ConfigList, ConfigDetail) |
| Panels | `src/components/` (VariantCompare, VerdictPanel, RolloutControls, TimeseriesChart, AuditTrail, ExperimentPanel, SplitBar, ConfirmDialog) |
| Mock service | `src/mock.ts` |

Key behaviours: detail page polls every 3 s and pauses while the tab is hidden; every
exposure-increasing action (start / approve / finalize / resume) confirms with the exact
before→after numbers and records the actor; roll back is always one click + confirm; a breach
turns the verdict panel and candidate card red and lands at the top of the audit trail.
