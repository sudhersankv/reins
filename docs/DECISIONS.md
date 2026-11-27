# Decision Log

Short records of decisions and why. Newest last.

## D1 — Track focus: 03 primary, 04 secondary, 01 as a free extra (Nov 27)
Track 03 has the top prize and rewards reusable developer tools on self-hosted Flagsmith. A project is judged in every
track it enters, so the Track 04 skill and a Track 01 experiment ride on the same work.

## D2 — Product: Reins, an open-source AgentControl for Flagsmith (Nov 27)
Research (docs/research/landscape.md) found ~100 public hackathon repos. VS Code extensions, toolbars, stale-flag finders,
one-command Docker setups, TUIs and "ship safely" skills are crowded. Nobody targets AI agent control. LaunchDarkly sells it
as AgentControl (paid add-on, May 2026). Flagsmith has no equivalent and no Langfuse integration. Flagsmith's own blog
recommends the exact architecture: prompt versions in a store, flag picks the version, evals as metrics, gradual rollout.

## D3 — Prompt text never lives in the flag (Nov 27)
The flag stores a prompt ref (`name@version`). Text lives in git (default) or Langfuse. Follows Flagsmith's blog warning
about "live-coding in production" and keeps prompts code-reviewed.

## D4 — Safety rule (Nov 27)
The system may make things safer on its own (rollback, pause). Anything that increases exposure (start, step up, finalize)
needs human approval. Covers "a human approves changes" and "safety around production changes".

## D5 — Guardrails use our own collector, not Experimentation results (Nov 27)
Experimentation results refresh about every 5 minutes and are built for deciding winners, not tripping alarms. The guard
needs fast per-variant windows, so the SDK sends runs to the control service as well as events to Flagsmith.

## D6 — Infra on Fly only; Fly Managed Postgres (Nov 27)
Local Docker is too heavy for the dev machine. Managed Postgres is least likely to break during judging.

## D7 — Track 04 skill is independent of Reins (Nov 27)
Uses only the official Flagsmith CLI and the shared flag convention, so it can be merged into Flagsmith's skills repo.
The migration idea is the least crowded skill idea (1 visible rival vs 6+ for "ship safely").

## D8 — Repo stays private until submission day (Nov 27)
Other teams are watching public repos. Make it public on Nov 29 before submitting.

## D9 — TypeScript everywhere, pnpm workspaces (Nov 27)
Matches knock-knock. Package name `reins` is free on npm.

## D11 — Optimise for Track 03; the other tracks are fallbacks (Nov 28)
Competitor watch run 2 (kickoff transcript, second-hand): a multi-track entry can win only one prize, judging is public,
deployment earns extra points. So every trade-off favours the Track 03 product (packaging, live URL, one-command
self-host, tests/CI, demo). Tracks 04 and 01 stay entered as fallbacks but never take time from Track 03 polish.
New closest rival `flagsmith-guardian` does generic guarded rollouts (Prometheus 5xx/p99, Bayesian promotion gate): the
README and video must contrast explicitly — they watch HTTP errors, Reins watches answer quality, token cost and latency
of AI-config variants, plus Langfuse traces. File one genuine upstream issue/PR from what we found (e.g. mv-options
PATCH 500 on 2.295.2) for maintainer visibility.

## D10 — Position on AI-specific guardrails, not generic auto-rollback (Nov 27)
Competitor watch v1 (docs/research/competitors.md): nobody does AI agent control, but `flag-circuit-breaker` already owns
"auto kill switch on error spikes" and `turnout` (154 commits, deployed, 650+ tests) sets the Track 03 polish bar.
So: the hero moment is a rollback triggered by **answer quality, cost or latency** (signals error rates never show), the
README carries a differentiation table, and we match the packaging bar: live URL, one-command setup, CI badge, test count.
