# Demo video — script and shot list

**Silent cut is built (live-LLM edition):** `reins-demo-silent.mp4` (2:46.0, 1280×720, 30 fps,
H.264 + silent AAC), reproducible via `node scripts/capture/video/build.mjs` (sources:
`docs/assets/hero-live.webm` + `hero-live-events.json`, screenshots, stills). You read the
**Voice** column over it; the **Screen** column is what is actually on camera in the cut.
Captions carrying the key line of each scene are already burned in (lower third), so the video
works muted. Scenes 5–7 carry a small **"real models · simulated users"** corner tag: the models
and judge are real (control `claude-sonnet-5-5` grounded, candidate `claude-haiku-4-5` "from
memory", judge `gpt-5-4-mini`); the users are simulated.

The judges score four things. Each scene says which one it serves: **F** = use of Flagsmith,
**I** = impact, **C** = creativity, **D** = clear demo.

| # | Time | Screen | Voice | Serves |
|---|---|---|---|---|
| 1 | 0:00.0–0:12.0 | Title card: "This AI support bot just got **10× cheaper**." + "It also started giving wrong answers." + pill "error rate 0.0%". | "This AI support bot just got ten times cheaper. It also started giving wrong answers. And not a single error was thrown." | I |
| 2 | 0:12.0–0:30.0 | Card, three lines: *LLM regressions are silent* · *Every prompt change is a redeploy* · *"Prompt text in a flag is live-coding in production"* (Flagsmith's blog). | "Teams change prompts and models every week. LLM regressions are silent, every change is a redeploy, and Flagsmith's own blog warns that putting prompt text in a flag is live-coding in production." | I |
| 3 | 0:30.0–0:48.0 | Title **Reins — runtime control for AI agents on self-hosted Flagsmith** + the architecture diagram (agent → Flagsmith flag/Experimentation/Feature Health ← Reins control service; Langfuse optional). | "Reins turns your agent's prompt, model and parameters into a Flagsmith flag, rolls new versions out behind guardrails on quality, cost and latency, and rolls them back on its own." | F C |
| 4 | 0:48.0–1:06.0 | Flagsmith dashboard, edit-feature panel of `ai_live_demo` (Development, `flagsmith-flag-live.png`): control value JSON (`claude-sonnet-5-5`, `support_bot@1`) and the `candidate` variant (`claude-haiku-4-5`, `support_bot@2`, 0%). Slow pan. | "Here's the flag. Each variant is a tiny JSON document: which model, which prompt version, which parameters. The prompt text itself lives in git or Langfuse, never in the flag." | F |
| 5 | 1:06.0–1:16.0 | Live console on `ai_live_demo`: rollout started as actor `demo`, card flips to CANARY at **20%**, runs accumulate (control `claude-sonnet-5-5` vs candidate `claude-haiku-4-5`), and the verdict panel turns red — "GUARDRAIL BREACH — quality 0.16 vs 1". | "I start a rollout of a cheaper candidate — small model, lean prompt. More exposure needs a named human. Twenty percent of traffic first." | F I |
| 6 | 1:16.0–1:22.0 | Insert card: **one real answer pair** — "How much does the Pro plan cost?" Control: "$24 per seat per month, or $240 per seat per year" (judge 1 · coverage 1.00). Candidate: "around $99 a month" (judge 0 · coverage 0.00). Judge: gpt-5-4-mini. | "And here's why the guard fired. Real answer, real judge: the candidate confabulates the price." | C D |
| 7 | 1:22.0–1:46.0 | 2 s freeze, zoomed on the red verdict. Then the incident view (`console-rollback-live.png`): ROLLED_BACK badge, stopped stepper at 20%, audit "Guardrail breach — **quality 0.139 vs 1, threshold −0.10**" and "Automatic rollback applied", split bar back to 0%, Resolve action. Then the Flagsmith Health tab (`flagsmith-unhealthy-live.png`): Unhealthy Events, "guardrail: quality — 0.139 vs 1". | "Cheaper, faster, zero errors — every dashboard would call it a win. But quality is about zero point one four against one. Guardrail breach. Reins sets the candidate back to zero percent through Flagsmith's API and reports the incident to Feature Health, numbers included. No human had to be awake." | F I D |
| 8 | 1:46.0–2:08.0 | Card ("real models · simulated users"): experiment `concise` vs control — exposures 155/146, quality 1.000 vs 0.999, cost $0.003043 vs $0.001828 (**−40%**), p95 2 573 vs 2 196 ms; Flagsmith inference "lift −0.1%, chance-to-be-best 12% — Consider rolling out concise". Then Flagsmith's own results page (`flagsmith-experiment.png`): "12% Winner Probability Confirmed … Consider rolling out concise to all users", 300 enrolled. Slow pan. | "When a change looks good, Reins hands the decision to Flagsmith Experimentation. Every answer reports quality, cost and latency as events, Flagsmith's Bayesian engine picks the winner, and shipping it is one approved click." | F |
| 9 | 2:08.0–2:22.0 | Terminal card: `node scripts/deploy-fly.mjs --prefix acme --yes` → acme-flagsmith / acme-control / acme-pg URLs; "~10–15 min · idempotent · optional Langfuse". | "All of it is open source and self-hosted. One command deploys Flagsmith, the Reins control service and optionally Langfuse on your own account. Prompts and traces never leave your infrastructure." | I |
| 10 | 2:22.0–2:36.0 | Bench card: with-skill 3/3 PASS at 11,808 median completion tokens (knock-knock), 2/2 PASS at 3,013 (small fixture), baseline 0/2 PASS at 53,023 — plus a green **PARITY PASS 3/3** chip. | "And for teams with prompts hard-coded everywhere: our agent skill moves them into Flagsmith with the official CLI, dev first, checked for parity, in a few thousand tokens." | F C |
| 11 | 2:36.0–2:46.0 | End card: repo `https://github.com/sudhersankv/reins`, console `https://reins-control.fly.dev`, "Track 03 · Build on Open Source Flagsmith". | "Reins. Ship AI changes like you ship features. Links below." | — |

## Recording notes

- Record the voice in one take per scene; the cut is final at **2:46.0** — if a line runs long,
  trim words, not the video.
- Spoken numbers must match the footage. The guard's audit line reads **quality 0.139 vs 1,
  threshold −0.10**; the verdict panel re-evaluates live and shows **0.16 vs 1** — say "about
  zero point one four against one", never a precise decimal. Deltas on the candidate card: cost
  **×0.10** ($0.00032 vs $0.0031), p95 **×0.67** (1.37 s vs 2.04 s), error rate 0.0%, quality
  0.16 vs 1.00.
- The live webm ends before the rollback renders in the console (the guard fired ~6 s after
  start; the recording stops at 24.6 s). The rollback beat therefore plays through the incident
  screenshot (`console-rollback-live.png`) — don't narrate it as live footage.
- Scene 5 has no confirm dialog on camera (the rollout was started via the API as actor `demo`);
  the human-approval point lands through the audit trail.
- Scene 6's answer pair is verbatim from `docs/assets/live-examples.md` (Pro plan question).
- Scene 8's numbers are the REAL-LLM experiment (`docs/experiment.md`, final 2026-11-29):
  exposures 155/146, quality 1.000 vs 0.999, cost −40%, lift −0.1%, Flagsmith "Consider rolling
  out concise". Say "statistically indistinguishable on quality, forty percent cheaper" if you
  want a second line.
- Scene 10's token figures come from `skills/migrate-ai-config-to-flagsmith/README.md` "Token
  count" (bench harness, WS9b/WS9c).
