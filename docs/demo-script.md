# Demo video — script and shot list

Target length **2:50–3:00**. You read the **Voice** column; the **Screen** column is what's on camera.
Footage comes from `scripts/capture` (`docs/assets/hero-raw.webm`, screenshots) plus short terminal
clips. Speak slowly; every line is written to fit its time slot at about 150 words per minute.

The judges score four things. Each scene says which one it serves: **F** = use of Flagsmith,
**I** = impact, **C** = creativity, **D** = clear demo.

| # | Time | Screen | Voice | Serves |
|---|---|---|---|---|
| 1 | 0:00–0:12 | Support bot answering confidently. Overlay: "error rate 0.0%". Then a red overlay on one answer: "wrong". | "This AI support bot just got four times cheaper. It also started giving wrong answers. And not a single error was thrown." | I |
| 2 | 0:12–0:30 | Three short text cards: *silent regressions* · *prompt changes need a redeploy* · *prompt text in a flag is live-coding in production* (quote Flagsmith's blog). | "Teams change prompts and models every week. LLM regressions are silent, every change is a redeploy, and Flagsmith's own blog warns that putting prompt text in a flag is live-coding in production." | I |
| 3 | 0:30–0:45 | Title: **Reins — runtime control for AI agents on self-hosted Flagsmith.** Architecture diagram from the README. | "Reins turns your agent's prompt, model and parameters into a Flagsmith flag, rolls new versions out behind guardrails on quality, cost and latency, and rolls them back on its own." | F C |
| 4 | 0:45–1:00 | Flagsmith dashboard: feature `ai_support_bot`, its control value JSON and the `candidate` option. | "Here's the flag. Each variant is a tiny JSON document: which model, which prompt version, which parameters. The prompt text itself lives in git or Langfuse, never in the flag." | F |
| 5 | 1:00–1:15 | Reins console → New rollout → Start. The confirm dialog: "candidate goes from 0% to 5% of Development traffic", actor recorded. | "I start a rollout of a cheaper candidate: a small model with a lean prompt. Anything that exposes more users needs a named human. Five percent first." | F I |
| 6 | 1:15–1:45 | Hero recording, sped up ×8 in the middle: variant cards filling in, candidate quality falling, cost and latency green. Slow down at the breach. | "Traffic flows. The candidate is cheaper, it's faster, it throws zero errors — every dashboard you have would call it a win. But Reins is judging the answers, and quality is falling." | C D |
| 7 | 1:45–2:05 | Real time: verdict turns red "quality 0.45 vs 0.88, threshold −0.10"; audit trail: "Automatic rollback applied"; split bar back to 0%. Cut to Flagsmith → feature → Health tab: "guardrail: quality — 0.453 vs 0.9" (`docs/assets/flagsmith-unhealthy.png`). | "Guardrail breach. Reins sets the candidate back to zero percent through Flagsmith's API and reports the incident to Flagsmith's own Feature Health, numbers included. No human had to be awake for that. Rolling back is the one thing it's allowed to do alone." | F I D |
| 8 | 2:05–2:25 | Experiment mode: `concise` variant vs control in Flagsmith Experimentation; results panel with exposures and win probability. | "When a change looks good, Reins hands the decision to Flagsmith Experimentation. Every answer reports quality, cost and latency as events, Flagsmith's Bayesian engine picks the winner, and shipping it is one approved click." | F |
| 9 | 2:25–2:38 | Terminal: `node scripts/deploy-fly.mjs --prefix acme --yes` (sped up) → summary with URLs. Quick cut to Langfuse traces tagged `variant:candidate`. | "All of it is open source and self-hosted. One command deploys Flagsmith, the Reins control service and optionally Langfuse on your own account. Prompts and traces never leave your infrastructure." | I |
| 10 | 2:38–2:52 | Agent running the skill on the knock-knock game; plan table; `PARITY PASS 3/3`; token numbers from the bench table. | "And for teams with prompts hard-coded everywhere: our agent skill moves them into Flagsmith with the official CLI, dev first, checked for parity, in a few thousand tokens." | F C |
| 11 | 2:52–3:00 | Repo URL, live console URL, "Track 03". | "Reins. Ship AI changes like you ship features. Links below." | — |

## Recording notes

- Record the voice in one take per scene; leave half a second of silence at each end for cutting.
- Scene 6 is the only long piece of footage; it's fine to speed the middle up as long as the on-screen
  numbers stay readable at the moment you speak them.
- Exact numbers spoken in scenes 6–7 must match the footage. If the recorded run shows different values
  (for example 0.47 vs 0.89), change the voice line to match before recording.
- Scene 10's token figure comes from `skills/migrate-ai-config-to-flagsmith/bench/results/summary.md`.
