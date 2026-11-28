# Competitor Intelligence — TOGGLEWARS (WS3)

## Run 3 — 2026-11-28, 10:00 IST (~34 h to deadline)

### Run 3 executive summary

1. **No new direct threats.** Only 6 new repos since run 2 (the wave is flattening): T01 apps, one T02 preflight, one perf-experiment tool. Zero new repos on prompt/llm/langfuse/openai/guardrail/eval. The one "flagsmith prompt" hit is our own public repo.
2. **Correction (upgrade): ayushsurana2207/flagledger is closer to us than run 2 credited** — deep README read shows a model-as-flag (`ai_analyst` value picks claude-opus/sonnet, no redeploy), a Price check running 12 real Claude Opus/Haiku searches to measure true cost/call, surgical segment-override guardrails with approve/revert, drift alerts via signed webhooks, Feature Health writeback, live deployment. Still missing: prompts/params as flags, LLM *quality* evals, **automatic** rollback, Langfuse, rollout state machine, agent SDK.
3. **Guardian stays generic** (0 AI-signal lines in README) but is feature-complete: 74 commits, added PAUSED/resume operator controls + structured incident records Nov 27, security hardening (fail-closed prod, HMAC, secret scrubbing). No AI pivot.
4. **interface-wars tripled down (15→48 commits)**: 255 trials, registered grader + sensitivity analyses; headline now honestly reads "cli+skill won under the registered grader; stricter enrollment rule makes it inconclusive"; skill cut mean cost 63%, turns 10.2→5.1; the kickoff CLI-over-MCP claim is timestamped at 23:28 of the stream.
5. **Judging pages unchanged** (rules, FAQ, scorecard identical to run 2). New signal: **submissions are LIVE** since Nov 27 (Telegram/organizer post); Luma mirror page exists. Nothing else new from organizers.

### New entries since run 2 (all low threat)

| Repo | Track | Idea | ★/commits | Note |
|---|---|---|---|---|
| Shobhnik13/perfflags | 01/03 | Turn flagged fixes into experiments measured by Lighthouse on real browsers; ship only the winner | 0/4 | Deployed Vercel; perf niche, not AI control |
| human-j117/flagsmith-rollout-preflight | 02 | Agent turns ticket → intent.json; digest-gated single write | 0/1 | Has demo.mp4; thin |
| MahiJain-11/ToggleWars-Dropoff_detective | 01 | Checkout drop-off A/B analytics | 0/2 | Early |
| Krishna-Choudhary-06/flagsmith-ab-test · suman05-cloud/Toggle-Wars | 01 | T01 apps | low | Noise |
| sudhersankv/reins | — | **ours** (public, as required) | — | Noted: our positioning is now publicly visible; expect look-alikes by Sunday — first-mover framing matters |

### Movement of H-level threats (run 2 → run 3)

| Repo | Commits | AI/LLM signals added? | Notes |
|---|---|---|---|
| Shubhamver45/flagsmith-guardian | 73 → 74, pushed 28th 04:26 | **No** (0 AI lines) | Added PAUSED/resume + incident records Nov 27; security hardening; feature-complete |
| ayushsurana2207/flagledger | 7 (stalled) | **Yes — was already there** (model-as-flag, Claude price checks) | Upgrade to H-adjacent; see correction above |
| tharunkumardeveloper/turnout | 100+, pushed 28th 01:27 | No | Still 10★; live URL up |
| PDGamerSG/interface-wars | 15 → 48 | (is an AI experiment, not AI control) | Registered grader + sensitivity analyses; T04 skill ships in repo |
| LangerSword/verdict (Docket) | 18 → 20 | No | Product site live |
| 0xvikram/ship-safely | 8 (stalled) | No | Complete; upstream PRs #122/#123 open |
| fierce-fly239/flag-circuit-breaker | 6 (stalled since 26th) | No | Likely final |
| Also active: unity 24→27, incident-triage 15→16, FlagSmithOps 29→32, Docket 18→20. Stalled/complete: promote, CAVDAX, sansynx, migrate-parity (still no video), slack-approvals, prove-it-works, early-access, understudy, preflight, firebreak | | | |

### Track 04 token bar (unchanged from run 2)

No new serious skill entries. Bar stands: whole-job output ≤ ~1,600 tokens (ship-safely 1,638; incident-triage 1,679), SKILL.md ≤ ~1,300 tokens, with/without table (6+ entries), measured multi-run benchmarks (promote 20 trials; interface-wars 255). migrate-parity (21 commits) remains the only other migrate-family skill and still has no video and a "WIP" README.

### Judging signals (run 3)

- **Submissions are live** (organizer Telegram, Nov 27) via the site submit page.
- Rules, FAQ, scorecard: **unchanged** since run 2 (re-fetched both pages).
- Kickoff CLI-over-MCP preference now pinned to **23:28** of the stream (via interface-wars).
- No new judge/organizer guidance posts found on X/LinkedIn/Telegram beyond the submissions-live reminder.

### Recommendations (updated — top 5 concrete moves for T03)

1. **Add a "How is this different" table to the README naming the adjacent entries** (they're public; naming them shows confidence): Guardian = Prometheus 5xx/p99 canary automation; FlagLedger = after-the-fact margin analytics with approved fixes; Reins = the AI runtime itself — prompts/model ids/params as flag values, quality+cost+latency budgets enforced at runtime, rollback automatic, experiments decided by Flagsmith Experimentation.
2. **Video hero scene, non-negotiable**: live Langfuse quality score dips (or $/latency spikes) mid-rollout → automatic rollback → approval gate for any exposure increase → Flagsmith Experimentation panel deciding the AI variant. Show console and Flagsmith UI in one frame at least once; keep 15 s problem intro.
3. **Steal FlagLedger's two best README devices**: a "delete Flagsmith" table (one row per Flagsmith feature doing real work in Reins: multivariate remote config for prompts/models, Experimentation + warehouse, Feature Health writeback, webhooks for drift, segment overrides for the exposure state machine) and a "things we learned about Flagsmith" list — both signal depth to judges.
4. **Reuse/packaging proof**: one-command setup for strangers, deployed console with read-only judge access (URL + creds in the submission), test count + CI badge (~430), license. Deploy is "extra points" per the stream — we have it; say so.
5. **T04**: publish the bench numbers (3/3 vs 0/2 baseline; ~11.8k completion tokens real repo, ~3k fixture) beside the bar table from run 2, and frame the skill as the only migrate-*AI-settings* entry. If a fresh genuine CLI/docs issue surfaced during the bench, file it — 5+ rivals already have upstream visibility.

### Run 3 search queries (delta vs run 2)

- Re-ran all run-2 queries (main `flagsmith` created>11-20, `"toggle wars"`, agent/skill/mcp, prompt/llm/langfuse/guardrail/eval, hackathon). Diff vs run-2 result files: +6 repos.
- Commit-count movement on 30 known repos; AI-signal keyword grep (`llm|langfuse|prompt|openai|claude|gpt|token cost|model switch|quality score|ai agent`) on 5 leader READMEs; full README re-read of flagledger and interface-wars; meta (stars/homepage/topics) on 10 leaders.
- Re-fetched hackathon main page + rules page (diff: none). Organizer channels: found "Submissions are now LIVE" (Telegram, Nov 27) + Luma mirror.

---

## Run 2 — 2026-11-28, 03:00 IST (~41 h to deadline)

### Run 2 executive summary

1. **New direct threat: Shubhamver45/flagsmith-guardian (T03, 73 commits)** — automated guarded rollouts for self-hosted Flagsmith: staged canaries, Prometheus guardrails, auto-rollback in 3.7–7.3 s, promotion gated on Flagsmith's Bayesian results + SRM, webhook drift detection. Closest architecture to our guard loop — but generic ops signals (HTTP 5xx, p99), zero AI. Our AI-specificity is now mandatory, not optional.
2. **New creativity front-runner: PDGamerSG/interface-wars (T01+T04)** — used Flagsmith Experimentation itself to decide MCP vs CLI vs CLI+Agent-Skill for AI agents: 255 verified trials, cli_skill won 100% correct at $0.0013/job, 20.3k input tokens vs MCP's 130.9k. Validates our T04 approach and gives the ecosystem its token gospel.
3. **Our idea is still uncontested**: "flagsmith prompt/llm/langfuse/openai/guardrail/eval/ai" searches = 0 new repos; nobody does prompts/models/params as flags, LLM-quality rollback, or Langfuse. rollout-marshal ("model migration") deleted its README — dead.
4. **T04 token bar is now quantified** — 6+ entries publish with/without-skill tables; whole-job output ~1,600–1,900 tokens and SKILL.md ≤ ~1,300 tokens is the competitive line; interface-wars ran 255 trials.
5. **Judging signals**: ~4,000 registered; judging is public (scores/comments visible); multi-track entries **can win only one prize**; deploy = "extra points, not required"; Flagsmith wants creative metrics + real-world value; CLI preferred over MCP on the kickoff stream (secondhand).

### New threats (found since run 1)

| Repo | Track | Idea | ★/commits | Deployed? Video? | Threat | Note |
|---|---|---|---|---|---|---|
| Shubhamver45/flagsmith-guardian | 03 | Guarded rollouts: staged canary, Prometheus guardrails, auto-rollback, Bayesian+SRM promotion gate, drift detection | 0/73 | — / CI | **H** | Closest to our guard loop; generic (non-AI) signals; requires Prometheus; honest limits |
| PDGamerSG/interface-wars | 01+04 | Experimentation decides MCP vs CLI vs CLI+skill for agents; 255 trials | 0/15 | Results in README / — | **H** | Creativity leader; skill (flagsmith-ops) also T04; not AI-config control |
| 7dracoder/preflight-flagsmith | 03/04 | Rehearse a flag change on 5,004 identities via Flagsmith's own engine; blast-radius %, CI exit code, dead-rule detection | 0/14 | — / — | M-H | Polished "impact analysis" niche |
| sadiyasyed28/FlagGuard | 02+04 | Release-safety co-pilot: pre-prod checks, verdict, rollout/rollback plan | 0/9 | — / 39 tests badge | M | Human-in-control framing |
| freakyshake/flagsmith-change-plan | 04 | terraform-plan for flags + zero-token undo | 0/8 | GH site / — | M | Token table: 2.4× fewer; undo = 0 tokens |
| jasonetorres/flagsmith-webstorm | 03 | JetBrains IDE plugin: gutter toggles, inspections, experiments tab | 0/7 | Screenshots / soon | M | Author is JetBrains DevAdv |
| Sher110106/flagsmith-flag-cleanup (+demo repo) | 04 | Stale-flag removal end to end, test-gated PR, archive after merge | 0/3 | Demo repo / mp4 in release (2:54) | M | Flag-debt niche now 5+ entries — saturated |
| Idris-mohammad/flagsmith-flag-cleanup · DikshantJangra/flagsmith-flag-retire · UserAkku/flag-retirement-skill · devanshuK45/flagsmith-flag-debt-skill | 04 | more flag-debt skills | low | — | L | Same crowded niche |
| deekshithap-07/flagsmith-code-fixer-ab (PatchLab) | 01 | A/B test of AI bug-fix UX (diff-first vs explanation-first) | 1/3 | — / — | L | AI-flavored T01, not runtime control |
| Apihpih96/flagpilot | 02/04 | Review-gated experiment planner, digest-bound apply | 0/2 | — / — | L | Early |
| shreepalgoyal/trial-flagsmith-experimentation | 03/01 | Experiment protocols as code | 0/? | — | L | Unverified depth |
| vikaskumarsardar/flagsmith-experiment-kit | 01/03 | Next.js demo + setup/doctor/traffic CLIs | 0/? | — | L | Kit niche |
| Nancy9ice/ReckonAI-Flagsmith · nishant669/CampusSphereAI-Flagsmith | 01 | AI apps w/ experiments | 0/1 | Render / — | L | Thin |
| abhishiv17/flagsmith-ship-safely · pradhyumna896/agent-flagsmith · ~20 others (forks, empty, no-desc) | — | — | 0–1 | no | L | Noise |

### Movement of run-1 threats

| Repo | Run 1 → Run 2 | Movement |
|---|---|---|
| tharunkumardeveloper/turnout | 100+ commits, pushed 27th 19:39 | Still building hard; T03 benchmark |
| Shubhamver45/flagsmith-guardian | (existed 23rd, missed in run 1) 73 commits | **New H** |
| LangerSword/verdict → **Docket** | 8 → 18 commits | Renamed; product site + demo video in releases; upgraded |
| Shrinet82/flagsmith-promote | 8 → 10 | Added Flagsmith Cloud runs + full token table (−70% all tokens) |
| Harindulk/flagsmith-unity | 18 → 24 | Active |
| Princechhikara899/flagsmith-slack-approvals | 18 → 21 | Active |
| faizydroid/prove-it-works | 6 → 9 (+ new demo repo, agent-authored PRs) | Active |
| CAVDAX/CAVDAX-FlagSmith | 100+, pushed 21:15 | Active |
| 0xvikram/ship-safely | 8 (stalled) | Complete already; now filing upstream: CLI PR **#123** "print an undo command" |
| sansynx/flagsmith-rollback-lab | 7 (stalled) | PR #120 still open, unmerged |
| vanshwadhwa24/flagsmith-migrate-parity | 20 → 21 | Still no video, still "WIP" |
| fierce-fly239/flag-circuit-breaker | 6, stalled since 26th | Video already up; watch for weekend push |
| ayushsurana2207/flagledger | 7, stalled | — |
| milkandvodka/understudy | 26, stalled | Complete (video + result) |
| Adarsh-Polsey/flagsmith-preflight | 30, stalled | Complete |
| amanrane28coder/FlagGate · muimuiYoHo/experiment-steward · rushibhosalepro/FlagSmithOps · janitestkr-collab/…triage · Friends43NM/flagledger · loga224/ZeroHour · Yash636261/firebreak | unchanged | Feature-complete, polishing |
| kotwalsopan158-hue/promptvault | 13 → 17 | Still T01 prompt-library app, not a threat |
| abebars/rollout-marshal | README deleted | **Dead** |
| hinan4/FlagGuard-AI · kunduarka089/FeatureGuard-AI · shahkavya23/flagpilot · kcprabin/Flagsmith_Agent · Gemmahadi/flagged-trader | stalled ≤9 commits | Confirmed vaporware |

### Track 04 token bar (published numbers)

| Entry | Whole-job output tokens | vs. no-skill | SKILL.md size | Method |
|---|---|---|---|---|
| 0xvikram/ship-safely | **1,638** | 5,127 (3.1× better) | ~1,285 tokens | measured table |
| janitestkr-collab/incident-triage | 1,679 (9 turns) | 1,930 | ~750 tokens | measured |
| Shrinet82/flagsmith-promote | 838 out / 187,945 all | −70% all, −75% out | ~980 tokens | **20-trial benchmark** |
| freakyshake/flagsmith-change-plan | 1,851 | 2.4× fewer total; undo 0 tokens | — | measured |
| Sher110106/flag-cleanup | 7.5k out | −56% out, −62% context | — | evals/ dir, rerunnable |
| ULLAS-7/flagsmith-why | 1,107 mean | 1,472 mean | — | multi-run means |
| PDGamerSG/interface-wars | — | cli_skill arm: 20,329 input/job, $0.0013, 100% correct (86 trials) | 1,950 tokens | **255 trials**, pre-registered |
| saanvikrishna/early-access | ~610k total | −12.9% out on one scenario | ~1,666 words | live Cloud, weak claim |

**Bar to beat:** whole-job output ≤ ~1,600 tokens, SKILL.md ≤ ~1,300 tokens, a with/without table, ideally ≥5 measured runs. Creative extras seen: zero-token undo, rerunnable evals dir, pre-registered benchmark.

### Judging signals (run 2)

From the kickoff-stream transcript (youtube/live/wm2mKxQDpHQ, Nov 23, Kunal + Flagsmith's Jacob Holmgren & Bakir Mehremic):
- ~4,000 registered. **Judging is online and public** — judge identities, scores, comments visible; all projects public after deadline.
- **Multi-track entries can win only one prize** ("we want more people to win") — optimize for T03, let T04/T01 support.
- Deployment: "helps, extra points, but you don't really need to deploy… we just want to see your project working and the GitHub repo."
- Jacob on what impresses Flagsmith: creative experiment use, *interesting* metrics (not just number-go-up), real-world value — "fixing a real problem for someone."
- Simulated traffic explicitly fine for T01 (twice).
- Secondhand (interface-wars README): on-stream, Flagsmith said they prefer **CLI over MCP**, "more performant" — aligns with our T04-on-CLI bet.
- WeMakeDevs "How to Win" (republished 20th): delete-Flagsmith test, honest credible intervals, one guardrail metric, 2–3 min video with 15 s problem, show the human-approval moment.
- Zeitgeist: participant filed core issue **#9153 "Show guardrail metrics on the experiment page"** — guardrail thinking is in the air; our T01 must name its guardrail metric explicitly.

### Upstream engagement (visibility play, growing)

- flagsmith-cli PRs from participants: **Aditya030207** ×3 (#119, #121, #124), **0xvikram** ×2 (#122, #123), **sansynx** (#120 skill PR, open). All open; #115/#118 merged but older.
- Core issues from participants: YashSoni998265 (#9152, #9153), NadyKor15 (#9133), Dakshhhhh-ops (#9136 MCP bug), TheNandinee (#9143).
- Implication: 5+ rival teams have maintainer visibility. A genuine CLI/docs issue or PR from us (if we hit one) is now close to table stakes.

### Recommendations (updated, ranked)

1. **Draw the AI line vs. Guardian explicitly** (README + video): Guardian/circuit-breaker watch Prometheus HTTP 5xx & p99; **we watch LLM quality scores, token/$ cost and latency via Langfuse, on flags that carry prompts/models/params**. One comparison table row each; don't argue, show.
2. **Video hero = multi-signal AI rollback**: quality score dips (or $/request spikes) mid-rollout → automatic revert → human approves any re-increase. This is the one scene no competitor can show.
3. **Publish our token numbers to the new bar**: whole-job output ≤ ~1,600 tokens; SKILL.md ≤ ~1,300; with/without table; ≥5 measured runs if time allows. The interface-wars result (skill+CLI ≫ MCP on cost/tokens/correctness) is the ecosystem tailwind — ride it with our own measurement, not a citation.
4. **Optimize for T03 as the single winnable prize** (multi-track = one win): reuse story, one-command setup, live console URL ("extra points"), tests + CI badge. turnout and Guardian set the packaging bar.
5. **One genuine upstream touch** (issue/PR against CLI or docs found while building) — 5+ rivals already have maintainer visibility.
6. **T01 write-up**: pre-registered hypothesis, honest credible intervals, and an explicitly named guardrail metric (zeitgeist point, cf. issue #9153).
7. **Show the approval moment in the video** (How-to-Win explicit) and keep 2–3 min with 15 s problem setup.
8. **Final sweep Nov 29 ~10:00 IST** (same queries + "guardian", "prompt", "model", "eval", "guardrail", "langfuse"): late publishers (deploy-day pushes) may force README/demo framing tweaks only.

### Run 2 search queries (new/changed vs run 1)

- Re-ran all run-1 queries. Added: `"flagsmith guardrail"` (0), `"flagsmith rollback" --created ">2026-11-20"` (1), `"flagsmith migrate" --created ">2026-11-20"` (1), `"flagsmith eval" --created ">2026-11-20"` (0), `"flagsmith ai" --created ">2026-11-20"` (0 — note: search treats "ai" loosely)
- `gh pr list --repo Flagsmith/flagsmith-cli --state all --limit 30`; `gh issue list --repo Flagsmith/flagsmith --limit 15`; author lookups on PRs 119–124, issues 9152/9153/9133/9136/9143
- Deep `gh api` (meta+commits+README) on 12 new repos; commit-count movement on 30 known repos; token-line grep of 11 T04 READMEs
- Webinar transcript via search result extract (youtube watch page, auto-captions); judging signals via WeMakeDevs "How to Win" (republished Nov 20), schedule page, LinkedIn/Telegram mirrors

---

## Run 1 — 2026-11-27, 15:57 IST (condensed)

Full scan: ~190 repos; ~30 deep-inspected. Saved query list: `gh search repos flagsmith --created ">2026-11-20"`; `togglewars`/`"toggle wars"`/`toggle-wars`; `"flagsmith prompt"/"llm"/"langfuse"/"openai"` (all 0); `"flagsmith agent"/"mcp"/"skill" --created ">2026-11-20"`; `"flagsmith hackathon"`; `wemakedevs`; `ship-safely`; issues/PRs in Flagsmith org; web (dev.to/LinkedIn/X — official posts only).

**Run-1 conclusions (still valid unless contradicted above):**
- Core idea uncontested (prompts/models/params as flags, LLM-quality guard loop, Langfuse integration): zero direct competitors; only rollout-marshal keyword-matched (now dead).
- T03 top 5 at the time: **turnout** (leader), CAVDAX, ayushsurana2207/flagledger, flagsmith-unity, sansynx/rollback-lab. Run 2 adds **Guardian** at rank ~2 and **Docket** rising.
- T04 leader: **ship-safely** (staged rollout + health-gate kill, video, token section); strongest evidence: **flagsmith-promote** (20-trial benchmark); direct migrate competitor: **vanshwadhwa24/flagsmith-migrate-parity** (WIP, flag-bucketing parity — different job from ours).
- Vaporware confirmed: ~12 "AI + flags" repos with ≤4 commits and no README.
- Crowded niches to avoid: toolbars, VS Code lenses, stale-flag finders, generic rollout/incident skills, approval bots.
- Run-1 threat table (abridged): H = turnout, flag-circuit-breaker, flagledger (margin), ship-safely, flagsmith-promote. M = CAVDAX, sansynx, unity, migrate-parity, understudy (T01), ZeroHour (T01), firebreak, LangerSword/verdict (now Docket), Friends43NM/flagledger, slack-approvals, FlagGate, experiment-steward, flagsmith-preflight, FlagSmithOps, early-access, incident-triage, prove-it-works, flagsmith-why, promptvault (T01, unrelated idea). L = everything else.
