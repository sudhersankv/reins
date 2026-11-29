# TOGGLEWARS — Project First Principles

We are building a project to win the Flagsmith Experimentation Hackathon (WeMakeDevs).
Source: https://www.wemakedevs.org/hackathons/flagsmith
Every decision in this repo must be checked against the principles below.

## Our target: Track 03 — Build on Open Source Flagsmith (PS5 + GTA 6)

- Judged on: **self-hosted Flagsmith**, integrations/plugins, developer tools, **easy for others to reuse**.
- Running Flagsmith is the starting point, not the project. Build the tool we wished existed, and package it so strangers can use it without asking us.
- Do not fork Flagsmith. Run the official images and build on top of them.
- Our own app (knock-knock, a Three.js game with AI agents) is the showcase example, not the product.

## The product: Reins

Runtime control for AI agents on self-hosted, open-source Flagsmith: prompts, models and params as flags, guarded
rollouts with automatic rollback, experiments decided by Flagsmith Experimentation, human approval for anything that
increases exposure. **`docs/SPEC.md` is the contract.** `docs/PLAN.md` is the status board. `docs/DECISIONS.md` records why.

Repo layout:

```
packages/sdk/        reins SDK (TypeScript)
apps/control/        collector + guard loop + console (Hono + React), Fly app reins-control
skills/              Track 04 agent skill
examples/            support-bot showcase
deploy/              Fly configs (flagsmith, control, langfuse); deploy/local for Docker users (never run by us)
docs/                SPEC, PLAN, DECISIONS, infra, research
```

## Secondary target: Track 04 — Flagsmith Agent Skills ($500 + merged upstream)

- One Agent Skill (per https://agentskills.io/specification) that completes a whole job with the **official Flagsmith CLI**.
- Must share the same flag conventions as the Track 03 tool so both entries are one coherent project.
- Judged on: completes the whole job, **token efficiency** (`--json` + `--jq`, record token count), creative CLI use, **safety around production changes** (dev first, human approval before prod).

## Hard deadline

- Hacking window: Nov 26, 8:00 AM IST → **Nov 29, 8:00 PM IST**. Late submissions are not accepted.
- Plan to be submission-ready by **Nov 29, 2:00 PM IST**, leaving time for the video and README.
- Cut scope before quality. A small working thing beats a large broken thing.

## Non-negotiable rules

1. Team of 1–4. Every member registers on the hackathon page. One project per team.
2. **Flagsmith must be a core part of the project.** Flags and experiments must do real work, not be decoration.
3. Submission requires all three:
   - a **public GitHub repository**
   - a **README** with setup steps and an explanation of how Flagsmith is used
   - a **short demo video** of the working project
4. AI coding tools are allowed, but every team member must understand and be able to explain all submitted code.
5. Open-source libraries, frameworks, public APIs and public datasets are allowed.
6. No plagiarism. Credit anything we reuse.
7. A project may enter multiple tracks and is judged in each one it enters.
8. Everyone on the team should star https://github.com/Flagsmith/flagsmith (AirPods draw).

## Tracks and what judges look for

| Track | Prize | Judges look for |
|---|---|---|
| 01 Test Something Real | $2,000 | One experiment done well; clear hypothesis; versions behind a flag; metric from real events; explainable results. Simulated traffic is OK. |
| 02 AI Agents + Feature Flags | $1,000 | Uses Flagsmith CLI / API / MCP; saves real time; **a human approves changes**; clear output. |
| 03 Build on Open Source Flagsmith | PS5 + GTA 6 | **Self-hosted** Flagsmith; integrations/plugins; developer tools; easy for others to reuse. |
| 04 Flagsmith Agent Skills | $500 + merged into official repo | Completes a whole job via the Flagsmith CLI; **token efficiency** (record token count of demo run); creative CLI use; safety around production changes. |

## Universal scorecard (every track)

1. **Use of Flagsmith**: is it core? Do flags/experiments do real work?
2. **Impact**: does it solve a real problem? Would a developer or team actually use it?
3. **Creativity**: new idea, or a familiar idea taken somewhere new?
4. **Demo video**: clearly shows the problem, what we built, and how Flagsmith fits in.

## Working principles derived from the above

- **Flagsmith first.** If a feature doesn't involve Flagsmith, question whether it belongs.
- **Depth over breadth.** One experiment or workflow done end to end beats many shallow features.
- **Real problem, real user.** Write down who uses this and why before building it.
- **Human in the loop.** Anything that changes production flags or code asks for approval first.
- **Reusable by strangers.** One-command setup, clear README, no "ask us how" steps.
- **Lean output.** Agent and CLI output stays small (`--json`, `--jq`); measure tokens.
- **Demo-driven.** Build toward the video. Every feature should be visible in it.
- **Explainable.** If we can't explain a piece of code, we don't ship it.

## Agent conventions

- Subagents use Opus (`neon-gw-anthropic/claude-opus-5-5`) — user override on Nov 29 for the UI revamp and
  everything after it. (Before that, cheaper models were used: kimi-k3, deepseek-v4-1-flash, glm-5-3 for reviews.)
- UI work follows `docs/design/reference-expand-ai.md` (the user's chosen design reference) and the skills
  `frontend-design`, `frontend-design-deslop`, `deslop-ui`, `financial-ui-patterns`.
- Never run Docker locally. All services (Flagsmith, Postgres, Langfuse, apps) run on Fly.io; `fly` CLI is authenticated.
- The main session is the orchestrator: it plans, writes briefs, reviews and commits. Workers do not commit.
- Every delivery is reviewed by an independent reviewer on a different model family (see `docs/PLAN.md` review protocol).
- Workers stay inside the directories their brief names. Shared files (`docs/SPEC.md`, root config) change only via the orchestrator.
- Secrets live only in `.env.local` (gitignored) and Fly secrets. Never in docs, code or reports.
- Dev machine is Windows (PowerShell). Scripts must work there; use Node scripts over bash where possible.
- Stack: TypeScript, Node 22, pnpm workspaces, vitest. Add deps with `pnpm add <dep> --filter <package>`.
- Every workstream documents what it built in its own README or in `docs/`.

## Submission checklist

- [ ] All team members registered
- [ ] Public GitHub repo
- [ ] README: problem, setup steps, how Flagsmith is used, tracks entered
- [ ] Demo video: problem → what we built → Flagsmith's role → results
- [ ] Track 01: hypothesis, metric, results screenshot written up
- [ ] Track 04: token count of the demo run recorded
- [ ] Submitted before Nov 29, 8:00 PM IST

## Key resources

- Experimentation docs: https://docs.flagsmith.com/experimentation
- Set up with a coding agent: https://docs.flagsmith.com/experimentation/set-up-with-a-coding-agent
- CLI docs: https://docs.flagsmith.com/integrating-with-flagsmith/CLI
- Agent Skills spec: https://agentskills.io/specification
- Demo app: https://github.com/Flagsmith/experimentation-demo-app
- Self-host (Docker): https://docs.flagsmith.com/deployment-self-hosting/hosting-guides/docker#experimentation
- Discord: https://discord.gg/hFhxNtXzgm
