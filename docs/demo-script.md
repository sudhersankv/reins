# Demo video script (STAR) — read this aloud over `reins-walkthrough.mp4`

About **3:00**. Read at a calm pace (~140 words a minute). Each block starts when its screen appears; the video holds
each screen long enough for its words. Words in **bold** are on screen at that moment.

---

## S — Situation · 0:00 – 0:30
*Screen: the Reins home page — the two answers side by side.*

Teams that build AI agents change their prompts and models all the time, to make answers better or cheaper.
The problem is that when an AI change goes wrong, nothing crashes.

Here's a real example from our test. We asked a support bot: how much does the Pro plan cost?
The current version says **$24 per seat per month**. A cheaper model, answering from memory, says **around $99 a month**.
Both sound confident. Only one is true. And no error was thrown.

## T — Task · 0:30 – 1:02
*Screen: "Cheaper, faster, and wrong."*

That cheaper version was ten times cheaper and faster, with zero errors. Every normal dashboard would call it a win.

*Screen: "Flagsmith is the dimmer. Reins is the smoke detector wired to it."*

Software teams already have a safe way to release risky changes: feature flags. A feature flag is a switch in your
code that you control from outside, so you can turn something on for twenty percent of users, and back off, without
redeploying. **Flagsmith** is an open-source feature-flag platform, and we run it on our own servers.

But Flagsmith can't tell whether an AI answer got worse. So the task was: build that missing part on top of
Flagsmith. We call it **Reins**.

## A — Action · 1:02 – 2:18
*Screen: "How a rollout goes."*

Here's how it works. The agent's prompt, model and settings live in one Flagsmith flag.
A new version starts at zero percent, and a person starts it at twenty percent.
Every answer is then scored by an independent judge model, and Reins records the cost and speed too.
Every thirty seconds, it compares the new version with the current one.

*Screen: the Reins console, the list of AI configs.*

This is the Reins console. Each row is a Flagsmith flag holding an AI configuration, with what Reins is doing,
in plain words.

*Screen: `ai_live_demo`.*

This is that real run. Answer quality fell to **0.14**, against **1.0** for the current version.
So Reins rolled it back on its own, through Flagsmith, about a second after it crossed the limit.
Below, you can see the flag that's serving, each limit, the rule that fired, and the timeline.
Reins may make things safer on its own, but every step up needs a named person.

*Screen: Flagsmith's dashboard, the feature's Health tab.*

This is Flagsmith itself. Reins reported the incident to Flagsmith's **Feature Health**, with the numbers.

*Screen: Langfuse, one traced answer.*

And every answer is traced in Langfuse, tagged with the version that produced it.

## R — Result · 2:18 – 3:00
*Screen: home page, the "Experiment" tab.*

The result: a bad AI change is caught by what it says, not by whether it crashes, and pulled back in seconds.
When a change is good, Reins hands the decision to **Flagsmith Experimentation**. A shorter prompt cut the cost per
answer by **forty percent**, with the same quality.

*Screen: "Your stack, one command."*

Everything is open source. One command sets up the whole stack on your own servers.

*Screen: the knock-knock pull request on GitHub.*

And our agent skill moved the hard-coded prompts of a real game into Flagsmith. Here's the pull request it made.

*Screen: the Reins repository on GitHub, then the coral sign-off.*

The code is at **github.com/sudhersankv/reins**, and the live console is at **reins-control.fly.dev**.
That's Reins: ship AI changes like features, and keep a hand on them.

---

### Links shown in the video
| What | Link |
|---|---|
| Reins home page and live console (read-only) | https://reins-control.fly.dev |
| Code | https://github.com/sudhersankv/reins |
| Self-hosted Flagsmith | https://reins-flagsmith.fly.dev |
| Self-hosted Langfuse | https://reins-langfuse.fly.dev |
| Agent skill's pull request | https://github.com/sudhersankv/knock-knock/pull/1 |
| Flagsmith bug we reported | https://github.com/Flagsmith/flagsmith/issues/9154 |

### Notes
- Every number you say (24 vs 99 dollars, ten times cheaper, 0.14 vs 1.0, forty percent) is on screen and comes from
  a real run.
- If a block runs long, pause the video while recording, or speak a little faster.
