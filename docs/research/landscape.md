# Landscape Research (Nov 27, 2026)

Synthesis of five parallel research passes. Raw counts and links are as of Nov 27.

## Competition from other hackathon entries (~100 public repos created Nov 20–27)

| Area | Status | Examples |
|---|---|---|
| VS Code extension, live flag values | Taken, polished | [Pranav-Singh-Devloper/flaglens](https://github.com/Pranav-Singh-Devloper/flaglens), [Varun2045/FlagLens](https://github.com/Varun2045/FlagLens) |
| Browser toolbar / devtools overlay | Crowded | [flagsmith-toolbar](https://github.com/YashSoni998265/flagsmith-toolbar), [ToggleDock](https://github.com/NottieCat/toggle-wars), flagsmith-override, x-ray extension |
| Stale-flag finders | Crowded | flag-debt, flagsmith-sweeper, flag-janitor, flag-reaper |
| One-command Docker setup | Official repo + several entries | [Flagsmith/self-hosted](https://github.com/Flagsmith/self-hosted) |
| TUI / env drift dashboards | 3+ entries | FlagDeck, mrjack-star/FlagLens, ToggleDock |
| Grafana experiments | 1 entry | [flagscope](https://github.com/abhi-0404/flagscope) |
| Slack approvals | 1 entry | flagsmith-slack-approvals |
| Track 04 "ship safely" | 6+ entries; leader far ahead | 0xvikram/ship-safely (also sent CLI PRs #122, #123) |
| Track 04 "migrate" | 1 entry | vanshwadhwa24/flagsmith-migrate-parity |
| **AI agent / prompt / model control** | **None found** | — |

## Market validation for Reins

- **LaunchDarkly AgentControl** (launched May 12, 2026; paid add-on, contact sales): prompts/models/params as runtime configs,
  guarded rollouts with automatic rollback on quality/cost/latency, online evals with LLM judges, experimentation.
  https://launchdarkly.com/docs/home/agentcontrol · https://launchdarkly.com/blog/introducing-agentcontrol/
- **Flagsmith's own blog** recommends prompt store + flag picks version + evals + progressive delivery, and names Langfuse:
  https://www.flagsmith.com/blog/progressive-delivery-llm-powered-features
- Flagsmith markets to AI teams: https://www.flagsmith.com/blog/best-feature-flags-for-ai-companies
- Flagsmith integrations list has **no Langfuse and no PostHog**: https://docs.flagsmith.com/third-party-integrations/
- r/LangChain: flag UIs "are usually absolute garbage for editing multi-line prompt templates."
  https://www.reddit.com/r/LangChain/comments/1rrkrfi/

## Other gaps found (not chosen, kept for reference)

| Gap | Evidence | Why not chosen |
|---|---|---|
| Env diff / promote / flags-as-code | [#542](https://github.com/Flagsmith/flagsmith/issues/542) open since 2021; CTO on [#7074](https://github.com/Flagsmith/flagsmith/issues/7074): "use our API to build a small CLI tool" | Another entrant is doing #542 in core; drift tools already exist |
| Guarded rollout / auto kill switch | LD paid; Flagsmith Release Pipelines closed beta, private code | Folded into Reins (guard loop) |
| Change requests, scheduling | Enterprise-only, private `workflows_logic` package | Rebuilding paid features may look hostile to the sponsor |
| Typed codegen / OpenFeature manifest | No Flagsmith tool; OFREP epic closed "not planned" Nov 26 | Low demo value |
| Testing helpers (Playwright fixtures, pytest plugin) | [python-client #135](https://github.com/Flagsmith/flagsmith-python-client/issues/135) by the CTO | Smaller impact story |

## Flagsmith facts that shape the build

- Change requests, scheduling, stale tagging, release pipelines: private EE packages (`api/app/settings/common.py`).
- Feature Health is open-source code (beta); can mark a flag unhealthy from webhooks. Nothing in OSS acts on it.
- Experimentation: works in open source; `EXPERIMENTATION_ENABLED=true`; "Flagsmith database" warehouse for trials;
  events at `/api/v1/events/`; **flag is locked while an experiment runs**; variations need a `key` label;
  exposures deduplicated per identity.
- Known self-hosted issues: events sent to Cloud instead of self-hosted ([nodejs-client #332](https://github.com/Flagsmith/flagsmith-nodejs-client/issues/332)),
  lost events ([#330](https://github.com/Flagsmith/flagsmith-nodejs-client/issues/330), [js-client #445](https://github.com/Flagsmith/flagsmith-js-client/issues/445)),
  Postgres JIT making event lookups time out ([#9132](https://github.com/Flagsmith/flagsmith/issues/9132)).
- CLI v2: `--json`/`--jq`, `eval --test` for CI gating, `api <path>` for anything else; self-hosted key env var is
  host-scoped (`FLAGSMITH_API_KEY_<host>_<port>`). No official skills repo yet; maintainers discussing in
  [flagsmith-cli #67](https://github.com/Flagsmith/flagsmith-cli/issues/67); PR #120 shows layout `skills/<name>/SKILL.md` + `scripts/` + `references/`.
