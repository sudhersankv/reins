# Submission-day runbook (Nov 29)

Deadline: **Nov 29, 8:00 PM IST**. Target: submitted by **2:00 PM IST**. Every step says who does it.

## Morning (by 12:00 IST)

| # | Step | Who |
|---|---|---|
| 1 | Final competitor sweep (WS3 run 3) — anything new that touches AI agents or prompts; adjust README positioning if needed | orchestrator |
| 2 | Redeploy `reins-control` so the latest console is live; re-run `node scripts/capture/screenshots.mjs` and check every PNG by eye | orchestrator |
| 3 | Record the voiceover from `docs/demo-script.md` (numbers in scenes 6–7 must match the footage) | **you** |
| 4 | Edit the video (footage in `docs/assets/hero-raw.webm` + screenshots + terminal clips), export ≤ 3:00, upload (YouTube unlisted or Loom), put the link in README | you + orchestrator |
| 5 | README: final test counts, video link, token-bench table from `skills/.../bench/results/summary.md`, live URLs | orchestrator |

## Going public (by 13:00 IST)

| # | Step | Who |
|---|---|---|
| 6 | Final secret scan of the whole git history (every `.env.local` value + DB passwords) | orchestrator |
| 7 | `gh repo edit sudhersankv/reins --visibility public --accept-visibility-change-consequences` | orchestrator, after your OK |
| 8 | knock-knock: push branch `migrate/kk-ai-config` and open the PR produced by the skill (link it in the skill README) | orchestrator, after your OK |
| 9 | Optional: `npm login` then `pnpm --filter reins publish --access public` so `npm install reins` works | **you** log in; orchestrator publishes |
| 10 | Make sure the read-only viewer token is in the submission notes so judges can open the live console | orchestrator |

## Submit (by 14:00 IST)

| # | Step | Who |
|---|---|---|
| 11 | Every team member registered on the hackathon page | **you** |
| 12 | Submit on the WeMakeDevs page: repo URL, video URL, tracks (03 primary; 04 and 01 also entered), short description (below) | **you** |
| 13 | Star https://github.com/Flagsmith/flagsmith (AirPods draw) | **you** |

### Short description for the form

> **Reins — runtime control for AI agents on self-hosted Flagsmith.** Prompts, models and parameters become
> Flagsmith flags. New versions roll out behind guardrails on answer quality, token cost and latency, roll back
> automatically when they get worse (even with zero errors), report the incident to Flagsmith Feature Health, and let
> Flagsmith Experimentation pick winners. Anything that exposes more users needs a named human.
>
> Proven with real models: a candidate that was 10× cheaper and threw zero errors answered "around $99 a month" where
> the truth was "$24 per seat", scored 0.14 vs 1.0 on quality, and was rolled back automatically at a 20% canary.
> In the Track 01 experiment, Flagsmith Experimentation showed a concise prompt cutting cost per answer by 40% at equal
> quality (300 users enrolled).
>
> Open source, one command to self-host the whole stack on Fly, Langfuse integration (prompts by version, traces tagged
> by variant), 444 tests in CI, and an Agent Skill that migrates hard-coded AI settings to Flagsmith with the official
> CLI (3/3 runs vs 0/2 without it; PR: https://github.com/sudhersankv/knock-knock/pull/1).
>
> Repo: https://github.com/sudhersankv/reins · Live console (read-only): https://reins-control.fly.dev — token in the
> README "Try it live" section.
