# Competitor Intelligence — TOGGLEWARS (WS3)

**Last checked:** 2026-11-27, 15:57 IST (re-run Nov 29 morning; ~6,000 signups, most repos publish late)

## Executive summary

1. **Our core idea is uncontested.** Zero repos for "flagsmith prompt/llm/langfuse/openai"; nobody ships prompts/models/params as runtime flags, LLM-quality guard loops, or Langfuse integration. The one keyword match ("model migration", abebars/rollout-marshal) is 1-commit vaporware.
2. **Track 03's bar is set by turnout** (10★, 100+ commits, deployed, 650+ tests): an Experimentation proxy for whole-release A/B tests. Live URL, tests, compose setup and a crisp "Flagsmith does the stats" line are table stakes.
3. **"Auto-rollback" is claimed territory**: flag-circuit-breaker (T03, video up) kills a flag on error-rate spikes; ship-safely (T04 leader) stages rollouts with health gates. Our rollback must be visibly *AI-specific* (quality/cost/latency), not generic 500s.
4. **T04 "migrate" is an officially suggested idea** with one direct competitor (flagsmith-migrate-parity, flag-bucketing parity, WIP); our AI-settings migration is distinct. Token-efficiency *evidence* is the bar (a rival ran a 20-trial benchmark).
5. **Human-approval-before-prod is everywhere** (official tips demand it). Not a differentiator; what matters is *what* is approved: exposure increases of an AI configuration.

## Threat table

| Repo | Track | Idea | ★/commits | Deployed? Video? | Threat | Note |
|---|---|---|---|---|---|---|
| tharunkumardeveloper/turnout | 03 | Proxy A/B-tests whole releases; Flagsmith picks winner | 10/100+ | Yes / — | **H** | Polish benchmark for 03 |
| fierce-fly239/flag-circuit-breaker | 03 | Auto kill switch on error-rate jump | 0/6 | Live page / YouTube up | **H** | Owns "auto-rollback" keyword |
| ayushsurana2207/flagledger | 03 | Margin/cost guardrails per variant; Feature Health writeback | 0/7 | Railway ×2 / screenshots | **H** | Closest to our cost angle; AI-search cost example |
| 0xvikram/ship-safely | 04 | Skill: staged rollout, health gates, instant kill | 0/8 | — / YouTube 2:36 | **H** | T04 leader; CLI PRs #122/#123 |
| Shrinet82/flagsmith-promote | 04 | Promote flags across envs, clone-rehearsed | 0/8 | — / demo-run doc | **H** | 20-trial benchmark: 65% fewer tokens |
| CAVDAX/CAVDAX-FlagSmith | 03 | Flag blast-radius, GraphBLAS + MCP | 0/100+ | Yes / — | M | Admits reusing pre-existing engine |
| sansynx/flagsmith-rollback-lab | 03+04 | Rollback rehearsal lab + CLI skill | 0/7 | Vercel / YouTube | M | PR #120 into flagsmith-cli |
| Harindulk/flagsmith-unity | 03 | Unity SDK: flags, live tuning, experiments | 1/18 | Docs+GIF / — | M | Different audience, strong execution |
| vanshwadhwa24/flagsmith-migrate-parity | 04 | Migrate flags + per-user parity check | 0/20 | — / — | M | Same job-family as our skill; WIP |
| milkandvodka/understudy | 01 | Rehearse experiment on AI personas | 0/26 | GH Pages / YouTube 87s | M | Strong T01: real −58% result, honest intervals |
| loga224/ZeroHour | 01 | Incident-recovery algo A/B test | 0/6 | Vercel / — | M | T01, deployed |
| Yash636261/firebreak | 02+04 | Find flag that broke prod; approved kill | 0/7 | — / CI | M | Incident niche |
| LangerSword/verdict | 03 | Release gates CLI + GH Action | 2/8 | — / — | M | Refuses shipping on noise |
| Friends43NM/flagledger | 03 | ISO-27001 tamper-evident audit sidecar | 1/8 | compose / YouTube | M | GRC niche |
| Princechhikara899/flagsmith-slack-approvals | 03 | Slack approve→flip bot + audit | 0/18 | — / — | M | Clean reuse story |
| amanrane28coder/FlagGate | 03 | Approval + hash-chained audit | 0/9 | Local / — | M | 104 tests |
| muimuiYoHo/experiment-steward | 02 | Human-approved experiment lifecycle | 0/12 | — / video | M | Polished T02 |
| Adarsh-Polsey/flagsmith-preflight | 02 | Agent: experiment idea→prod w/ approvals | 0/30 | — / GIF | M | Field-scanned 20 repos for wiring bugs |
| rushibhosalepro/FlagSmithOps · saanvikrishna/flagsmith-early-access · janitestkr-collab/flagsmith-incident-triage · faizydroid/prove-it-works · calebjohndan-hoop/flagsmith-experiment-closeout · ULLAS-7/flagsmith-why | 04 | cleanup+incident skills; early access w/ negative control; incident triage (video, tokens measured); whole-A/B-test skill dogfooded; closeout w/ SRM check; explain-why taxonomy | 0/6–29 | some / 2 videos | M | Solid T04 mid-pack, none AI-config |
| kotwalsopan158-hue/promptvault-toggle-wars | 01 | Prompt-library app + onboarding exp | 1/13 | Zip / DEMO.md | L | Name scary, idea unrelated |
| shahkavya23/flagpilot · kcprabin/Flagsmith_Agent · Gemmahadi/flagged-trader | 02 | NL→rollout plan; ADK+MCP release guard; flag-steered trading agent | 0/2–9 | Render / — | L | T02 only, thin |
| ~12 "AI + flags" repos (rollout-marshal, FeatureGuard-AI, FlagGuard-AI ×2, flagpilot ×3, toggle-wars-agent, governance-agent, FlagPreflight…) | 02/04 | various | ≤4 commits | no | L | **Vaporware/thin** (most no README) |
| ~90 others (A/B apps, toolbars, VS Code lenses, stale-flag finders, TUI dashboards) | 01/03 | — | low | some | L | Crowded, non-overlapping |

## H-level threats — detailed

**turnout (T03 front-runner).** Reverse proxy splits real visitors between two deployed site versions; self-hosted Flagsmith Experimentation computes all statistics; one flag change ships the winner. TS, Docker Compose, 650+ tests claimed, deployed console. README: "Turnout computes no statistics" — passes the delete-Flagsmith test. *Better than us:* positioning sentence, test count, live URL. *Counter:* different problem (can't express AI runtime control); match their packaging.

**flag-circuit-breaker (T03).** Java watcher: recently-enabled flag + error-rate breach → flag off via admin API. Live error graph, "BREAKER TRIPPED" banner, fake-traffic button, YouTube demo published. *Gaps:* single generic signal, binary kill, no staged exposure, no experimentation, no approval. Our video must show multi-signal AI rollback (quality / cost / latency) + approval-gated re-rollout — clearly a different league.

**ayushsurana2207/flagledger (T03).** Joins exposures/conversions with per-request cost events → margin per variant/cohort; writes margin health into **Flagsmith Feature Health**; drafts human-approved segment overrides; Claude analyst behind its own flag. Deployed on Railway beside self-hosted Flagsmith; their example is an AI-search cost leak. *Gap:* after-the-fact analytics, not runtime control — no SDK, no prompts/models as flags, no auto-rollback, no quality evals. *Action:* pre-empt in README: "FlagLedger says which variant made money; Reins keeps the AI inside budget while the experiment runs."

**ship-safely (T04 leader).** Shell Agent Skill: staged rollout, health gate per step, instant kill; ends only "on for everyone, flag removed" or "off with written trail". Published 2:36 video, "Measured: token efficiency" section; author filed CLI bug-fix PRs #122/#123 (maintainer visibility). *Gap:* generic code rollout, not AI config. *Action:* match their token evidence and dev-first safety story.

**flagsmith-promote (T04).** Idea overlaps others (env promotion) but **strongest evidence**: 20 headless Sonnet trials with/without skill — 10/10 vs 5/10 correct, 65% fewer tokens, 75% fewer tool calls; SKILL.md 42 lines (~950 tokens). *Action:* this is the token-efficiency bar; publish our own numbers (even 5 trials).

## Track 03 — top 5 overall

1. **turnout** — front-runner (above).
2. **CAVDAX-FlagSmith** — blast-radius engine, deployed HUD, MCP; may be discounted for reusing a pre-existing engine.
3. **ayushsurana2207/flagledger** — deployed, Feature Health integration is a genuinely creative touch.
4. **Harindulk/flagsmith-unity** — Unity SDK + live-tuning GIF + CI on self-hosted 2.295.2; "integration for a new platform" is exactly the brief.
5. **sansynx/flagsmith-rollback-lab** — deployed lab + video + T04 skill + CLI PR #120; double entry maximizes surface.

Just below: LangerSword/verdict, Friends43NM/flagledger, slack-approvals, FlagGate, flag-circuit-breaker.

## Track 04 — migrate/AI/rollout family

- **ship-safely**, **flagsmith-promote** — above.
- **vanshwadhwa24/flagsmith-migrate-parity**: inventory → plan (hash-approved) → apply (create-only) → per-user replay parity → gate. README admits "Work in progress. Not yet a submission." Different job from ours (flag bucketing vs AI settings), but if both submit "migrate" judges compare — our title must say *AI settings*.
- Active mid-pack (see table): early-access, FlagSmithOps, incident-triage, prove-it-works, experiment-closeout, flagsmith-why, sansynx (PR #120), firebreak.
- The official T04 tip list suggests exactly "ship safely / flag debt / put out the fire / prove it works / move us to Flagsmith" — entries cluster on all five. Our AI-settings migrate sits inside "move us" with a sharper, uncontested cut.

## Recommendations (ranked)

1. **Hero moment of the video = AI-specific auto-rollback**: Langfuse quality score or cost/latency degrades mid-rollout → automatic revert → approval prompt to re-try at higher exposure. Must look categorically different from flag-circuit-breaker's error-rate kill.
2. **README positioning sentence + differentiation table**: "prompts, models and params are flags; Experimentation picks the winner; the guard loop enforces quality/cost/latency budgets; a human approves every exposure increase." Rows vs. flag-circuit-breaker (multi-signal vs error-only; staged vs binary; approval-gated) and vs. FlagLedger (runtime control vs after-the-fact analytics).
3. **Match T03 packaging**: one-command setup, live public console URL, visible test count + CI badge, license. Judges click links.
4. **T04 evidence**: SKILL.md ≤ ~1k tokens; every script emits one JSON line; publish the demo-run token count; ideally a 5-run with/without-skill mini-benchmark. Title says "migrate hard-coded AI settings (prompts, model ids, temperatures)" — never bare "migrate".
5. **Make human approval theatrical**: visible approve/deny gate before any exposure increase — every serious rival shows one.
6. **Track 01 discipline** (understudy's bar): pre-registered hypothesis + decision rule, honest credible intervals, one guardrail metric; a well-explained inconclusive result beats a green number.
7. **Use Flagsmith depth rivals lack**: report guardrail status into Feature Health (flagledger proved it impresses), self-hosted event warehouse, `eval --test` in CI, CLI `--json/--jq` in the skill.
8. **Stay out of crowded niches** (toolbars, VS Code lenses, stale-flag finders, generic rollout/incident skills) — depth in the AI lane only.
9. **Optional upstream touch**: one genuine CLI/docs issue or PR found while building (0xvikram, sansynx gained maintainer visibility) — only if natural.
10. **Re-run this scan Nov 29 ~10:00 IST** (especially "prompt", "model", "llm", "guardrail", "rollback", "langfuse"): late publishers may force a README/demo-framing tweak, not code changes.

## Search queries used (for diffing next run)

- `gh search repos flagsmith --created ">2026-11-20" --limit 100` (100 results)
- `gh search repos` for: `togglewars` (3), `"toggle wars"` (50), `toggle-wars` (50), `"flagsmith prompt"` / `"flagsmith llm"` / `"flagsmith langfuse"` / `"flagsmith openai"` (**all 0**), `"flagsmith agent"` / `"flagsmith mcp"` / `"flagsmith skill"` with `--created ">2026-11-20"` (6/1/0), `"flagsmith hackathon"` (7), `wemakedevs` (40, mostly unrelated), `ship-safely` (10)
- `gh search issues/prs "hackathon"` in Flagsmith/flagsmith & flagsmith-cli; `gh pr view 120/122` (flagsmith-cli)
- Deep `gh api` inspection (meta + commit count + README) of ~25 repos above
- Web: "TOGGLEWARS flagsmith hackathon project demo"; `"toggle wars" flagsmith site:dev.to/linkedin.com/x.com` → only official posts; no competitor social posts yet
- Not checked (next run): Discord showcase, YouTube uploads, dev.to tag, the submission list itself
