# Demo video — what to say (about 3 minutes)

Talk to the viewer like you're showing a friend something you built. You don't need to read word for word; the lines
below are a natural version you can say as is. The grey cues tell you what's on screen. The silent video
(`reins-walkthrough.mp4`, no subtitles) holds each screen long enough for these words at a relaxed pace.

The structure underneath is STAR — Situation, Task, Action, Result — but you never say those words out loud.

**One term to use consistently:** an **agent config** is everything that decides how an AI agent behaves — which
model it uses, its prompt, and settings like temperature.

---

## Situation — the problem · 0:00 – 0:28
*(0:00 · on screen: the Reins home page, two answers side by side)*

Hi, I'm [your name], and this is Reins.

If you build AI agents, you change them all the time: a new prompt here, a cheaper model there.
And when one of those changes makes your agent worse, nothing breaks.

Look at this. I asked a support bot what the Pro plan costs.
The current agent says twenty-four dollars per seat. A cheaper version, answering from memory, says about ninety-nine
dollars a month. It sounds just as sure of itself. It's wrong. And there's no error anywhere.

## Task — what I set out to build · 0:28 – 1:00
*(0:28 · on screen: "Cheaper, faster, and wrong")*

That cheaper version was ten times cheaper and faster, with zero errors. Any normal dashboard would call it a win.

*(0:38 · on screen: "Flagsmith is the dimmer. Reins is the smoke detector wired to it.")*

Teams already have a careful way to ship risky changes: feature flags. A flag is a switch you control from outside your
code, so you can give a change to twenty percent of users and pull it back without redeploying.
Flagsmith is an open-source platform for that, and I run it on my own servers.
What Flagsmith can't do is judge an AI answer. That's the piece I built.

## Action — how Reins works · 1:00 – 2:27
*(1:00 · on screen: "How a rollout goes")*

Reins keeps each agent config in one Flagsmith flag. The prompt text lives in Git or in Langfuse, and the flag just
points at a version.
A new agent config starts at zero percent, and a person starts it at twenty.
From then on, a separate judge model scores every answer, and Reins tracks the cost and speed as well.
Every thirty seconds, it compares the new agent config with the current one.

*(1:19 · on screen: the Reins console — a list of agent configs)*

This is the Reins console. Every row is an agent config living in Flagsmith, and it tells you in plain words what Reins
is doing with it.

*(1:29 · on screen: the `ai_live_demo` page)*

Here's that real run. Quality dropped to point one four, against one point oh for the current agent.
So Reins pulled the new agent config back to zero on its own, through Flagsmith, about a second after it crossed the
limit. You can see which config is serving, every number against its limit, and the full timeline.
And one rule matters: Reins can always make things safer by itself, but every step up needs a real person to approve it.

*(1:56 · on screen: Flagsmith's dashboard — the Health tab)*

This isn't hidden in my own tool. Reins writes the incident into Flagsmith's Feature Health, with the numbers, right
where the team already manages its flags.

*(2:05 · on screen: Langfuse — prompt versions, then one traced answer from 2:13)*

And this is Langfuse, an open-source tool for managing prompts and inspecting every AI call.
Reins uses it both ways: it loads the prompt version the flag points to, and it logs every answer back, tagged with the
agent config that produced it and its quality score. So when something goes wrong, you can read the exact answers.

## Result — what you get · 2:27 – 3:09
*(2:27 · on screen: the home page — the Experiment tab)*

So a bad agent change gets caught by what it says, not by whether it crashes, and it's rolled back in seconds, even if
nobody's watching.
And when a change looks good, Reins lets Flagsmith's experiments decide. In my test, a shorter prompt cut the cost of
every answer by forty percent, with the same quality.

*(2:40 · on screen: "Your stack, one command")*

It's all open source, and one command sets up the whole stack, Flagsmith, Reins and Langfuse, on your own servers.

*(2:48 · on screen: the knock-knock pull request on GitHub)*

If your prompts are hard-coded today, there's an agent skill that moves them into Flagsmith for you. This is the pull
request it opened on a game I built.

*(2:57 · on screen: the Reins repository on GitHub, then the closing page from 3:03)*

The code is at github dot com, slash sudhersankv, slash reins, and the live console is at reins-control dot fly dot dev.
That's Reins: change your AI agents the way you ship features, and keep a hand on the reins.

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
- Every number you say (24 vs 99 dollars, ten times cheaper, 0.14 vs 1.0, forty percent) is on screen and comes from a
  real run.
- If you run long in a section, pause the video while you talk; nothing on screen depends on timing.
