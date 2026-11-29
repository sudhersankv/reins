# Reins — what to say (one page)

## The one-liner
**Reins is a safety layer for AI agents, built on self-hosted Flagsmith.** It puts an agent's prompt, model and
settings behind a Flagsmith flag, scores every answer, and rolls a new version back on its own when the answers get
worse, even when nothing errors.

## Flagsmith vs Reins (the part people mix up)

| | Flagsmith | Reins |
|---|---|---|
| What it is | The open-source feature-flag platform | What we built, on top of Flagsmith |
| Who built it | Flagsmith (we run their official image on Fly) | Us |
| What it does | Stores flags, splits traffic (e.g. 20% / 80%), runs A/B experiments, records Feature Health | Measures every AI answer (quality, cost, latency, errors), compares new vs current, rolls back through Flagsmith, asks a human before any step up |
| What it can't do alone | Tell whether an AI answer got worse | — |
| Analogy | The dimmer switch | The smoke detector wired to the dimmer |

Our three servers on Fly:

| Server | What it is |
|---|---|
| `reins-flagsmith.fly.dev` | Flagsmith itself |
| `reins-control.fly.dev` | Reins: the guard and the console, plus this presentation page |
| `reins-langfuse.fly.dev` | Optional: prompt versions and answer traces |

## Why it matters (say this with the real example)
1. Teams change prompts and models every week to save money or improve answers.
2. **AI regressions are silent.** A worse answer is not an error, so error dashboards stay green.
3. In our real run, a model **10× cheaper** answered *"around $99 a month"* when the truth was *"$24 per seat per
   month"*. Zero errors. Quality scored by an independent judge model: **0.14 vs 1.00**.
4. Reins caught it at a **20% canary** and set it back to 0% through Flagsmith's API about a second after the breach,
   then reported the incident to Flagsmith's own Feature Health.

## The five things Reins does
1. **One flag per AI config.** Model + prompt version + settings in a Flagsmith flag. The prompt text stays in git
   or Langfuse, never in the flag (Flagsmith's own blog calls prompt text in a flag "live-coding in production").
2. **Measures every answer.** Quality from a judge model, token cost, latency, errors, sent to Flagsmith
   Experimentation and to the Reins guard.
3. **Guards the rollout.** Every 30 s it compares the candidate with the current version. Worse → automatic rollback.
4. **Humans hold the throttle.** The system may only make things safer on its own. 20% → 50% → 100% needs a named
   person, recorded in the audit trail. Edits made directly in Flagsmith pause the rollout.
5. **Lets Flagsmith decide winners.** Experiment mode hands the A/B decision to Flagsmith's Bayesian engine. Our
   experiment: a concise prompt cut cost per answer by 40% at equal quality (300 users).

## Proof points (all real)
- Real-model rollback: quality 0.14 vs 1.00, 10× cheaper, 0 errors, rolled back at 20%.
- Track 01 experiment: −40% cost at equal quality, decided by Flagsmith Experimentation.
- Agent Skill (Track 04): migrated a real game codebase; with the skill 3/3 runs succeeded, without it 0/2.
  PR: github.com/sudhersankv/knock-knock/pull/1
- One command self-hosts the whole stack on Fly; 444 tests in CI; we reported a Flagsmith bug (#9154).

## Recording flow (about 3 minutes)
1. **Presentation page** (reins-control.fly.dev): read the headline, point at the two answers ($24 vs $99).
2. Scroll to **"Cheaper, faster, and wrong"**: the four readings and "How we measured".
3. Scroll to **"Flagsmith is the dimmer"**: explain what Flagsmith does vs what Reins adds.
4. Click **Open live console** → `ai_live_demo`: read the headline sentence, show the Flagsmith panel, the
   comparison, the guard verdict and the timeline ("Automatic rollback applied").
5. Open **Flagsmith** (reins-flagsmith.fly.dev → ai_live_demo → Health tab): the incident with the numbers.
6. Optional: **Langfuse** trace tagged with the variant; the **knock-knock PR** from the skill.
7. Close on the self-host command and the repo link.
