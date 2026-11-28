/**
 * Which rollout actions the UI may offer in each state, and the exact confirm
 * copy for exposure-changing actions. Mirrors the server state machine
 * (apps/control/src/rollout-machine.ts) and safety rule D4: anything that
 * increases exposure (start / approve / finalize / resume) needs an explicit
 * human confirm that states exactly what will change.
 */

import type { Rollout, RolloutAction, RolloutState } from "../api";

/** Actions legal in a given state, in display order (D4 enforced server-side too). */
export function legalActions(state: RolloutState, stepIndex: number, steps: number[]): RolloutAction[] {
  switch (state) {
    case "draft":
      return ["start", "cancel"];
    case "canary":
    case "ramp": {
      const atLastStep = stepIndex >= steps.length - 1;
      return [...(atLastStep ? [] : (["approve"] as const)), "pause", "rollback"];
    }
    case "full":
      return ["finalize", "pause", "rollback"];
    case "paused":
      return ["resume", "rollback"];
    case "rolled_back":
      return ["resolve"];
    case "done":
      return [];
  }
}

/** Does this action increase exposure or close an incident? → must confirm (D4). Pause acts immediately. */
export function needsConfirm(action: RolloutAction): boolean {
  return (
    action === "start" ||
    action === "approve" ||
    action === "finalize" ||
    action === "resume" ||
    action === "rollback" ||
    action === "resolve" ||
    action === "cancel"
  );
}

export interface ConfirmCopy {
  title: string;
  /** One sentence stating exactly what will change, with numbers. */
  what: string;
  fine: string;
  button: string;
  danger?: boolean;
}

const STATE_LABEL: Record<RolloutState, string> = {
  draft: "draft",
  canary: "canary",
  ramp: "ramping",
  full: "full rollout",
  done: "done",
  paused: "paused",
  rolled_back: "rolled back",
};

export function confirmCopy(
  action: RolloutAction,
  rollout: Rollout,
  environment: string,
): ConfirmCopy {
  const { candidateKey, steps, stepIndex } = rollout;
  const current = rollout.state === "draft" ? 0 : rollout.currentWeight;
  const next = steps[stepIndex + 1];
  const stateLabel = STATE_LABEL[rollout.state];

  switch (action) {
    case "start":
      return {
        title: "Start rollout?",
        what: `"${candidateKey}" goes from 0% to ${steps[0]}% of ${environment} traffic.`,
        fine: `The guard loop watches quality, error rate, p95 latency and cost every 30 s and rolls back automatically on breach. This action is recorded under your name.`,
        button: "Start",
      };
    case "approve":
      return {
        title: "Approve next step?",
        what: `"${candidateKey}" goes from ${current}% to ${next ?? current}% of ${environment} traffic.`,
        fine: `Guardrails keep running. You can pause or roll back at any time. This approval is recorded under your name in the audit trail.`,
        button: `Approve ${next ?? ""}%`,
      };
    case "finalize":
      return {
        title: "Finalize rollout?",
        what:
          rollout.mode === "experiment"
            ? `The experiment completes with "${candidateKey}" as winner and it ships to 100% of ${environment} traffic.`
            : `"${candidateKey}" becomes the control value for ${environment} — 100% of traffic — and the old candidate option is removed.`,
        fine: `This is the point of no easy return: the candidate replaces the current prompt/model config for everyone. Recorded under your name.`,
        button: "Finalize",
      };
    case "resume":
      return {
        title: "Resume rollout?",
        what: `"${candidateKey}" returns to ${rollout.currentWeight}% of ${environment} traffic (state: ${stateLabel} → ${rollout.state === "paused" ? "previous" : stateLabel}).`,
        fine: `The weight never changed while paused, so exposure resumes immediately. Recorded under your name.`,
        button: "Resume",
      };
    case "rollback":
      return {
        title: "Roll back?",
        what: `"${candidateKey}" drops to 0% of ${environment} traffic immediately${
          rollout.mode === "experiment" ? " and the experiment completes with control" : ""
        }. The feature is marked unhealthy in Flagsmith.`,
        fine: `This is the safe action — one click, recorded under your name. Resolve the incident later to mark the feature healthy again.`,
        button: "Roll back now",
        danger: true,
      };
    case "pause":
      return {
        title: "Pause rollout?",
        what: `The rollout freezes at ${rollout.currentWeight}% of ${environment} traffic; guardrails keep watching.`,
        fine: "",
        button: "Pause",
      };
    case "resolve":
      return {
        title: "Resolve incident?",
        what: `The rollout closes and ${rollout.feature} is marked healthy again in Flagsmith.`,
        fine: `Marks the incident resolved and Flagsmith Feature Health healthy. Recorded under your name.`,
        button: "Resolve incident",
      };
    case "cancel":
      return {
        title: "Cancel draft?",
        what: `The draft rollout on ${rollout.feature} is abandoned — no traffic changes.`,
        fine: `Use this to clear a draft you don't intend to start. Recorded under your name.`,
        button: "Cancel draft",
        danger: true,
      };
  }
}

export function actionLabel(action: RolloutAction, rollout: Rollout): string {
  switch (action) {
    case "start":
      return `Start at ${rollout.steps[0]}%`;
    case "approve": {
      const next = rollout.steps[rollout.stepIndex + 1];
      return next === undefined ? "Approve" : `Approve ${next}%`;
    }
    case "pause":
      return "Pause";
    case "resume":
      return "Resume";
    case "rollback":
      return "Roll back";
    case "finalize":
      return "Finalize";
    case "resolve":
      return "Resolve";
    case "cancel":
      return "Cancel draft";
  }
}
