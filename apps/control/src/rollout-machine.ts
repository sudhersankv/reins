/**
 * Pure rollout state machine (SPEC §5.2, safety rule D4). Transitions return the next state
 * plus side-effect *intents* so the whole machine is testable without I/O. The service layer
 * translates intents into Flagsmith Admin API calls (per rollout mode).
 *
 *   draft ─start─▶ canary ─approve─▶ ramp ─approve─▶ full ─finalize─▶ done
 *   canary/ramp/full/paused ─breach | manual_rollback─▶ rolled_back ─resolve─▶ done
 *   canary/ramp/full ─pause─▶ paused ─resume─▶ (previous state)
 *
 * D4: the system may make things safer on its own (breach, pause, manual_rollback by a human
 * or the system). Anything that increases exposure (start, approve, finalize, resume) is
 * human-only. `resolve` closes a rolled-back rollout and marks the feature healthy again.
 */

export type RolloutState =
  | "draft"
  | "canary"
  | "ramp"
  | "full"
  | "done"
  | "paused"
  | "rolled_back";

export type RolloutEvent =
  | "start"
  | "approve"
  | "finalize"
  | "pause"
  | "resume"
  | "breach"
  | "manual_rollback"
  | "resolve"
  | "cancel";

/** Who asked for the transition. Human actors must carry a name (recorded in audit). */
export type Actor = { kind: "human"; name: string } | { kind: "system" };

/** Side-effect intents, translated by the service layer per rollout mode. */
export type Intent =
  /** Rollout mode: set the candidate option's env-default weight. Experiment mode: ignored
   *  except weight 0, which maps to experiment complete(control). */
  | { type: "set_candidate_weight"; weight: number }
  /** Rollout mode: promote the candidate value to the control value and zero its weight.
   *  Experiment mode: complete(variant, candidate option). */
  | { type: "finalize" }
  /** Post a Flagsmith Feature Health event; the service layer attaches the reason text. */
  | { type: "health"; status: "healthy" | "unhealthy" };

export interface MachineState {
  state: RolloutState;
  /** Index into `steps` of the currently live step. Meaningless in draft/done/rolled_back. */
  stepIndex: number;
  steps: number[];
  /** State to return to on resume (canary | ramp | full). */
  pausedFrom: RolloutState | null;
}

export type TransitionErrorCode = "illegal_transition" | "forbidden_actor" | "invalid_state";

export interface TransitionError {
  code: TransitionErrorCode;
  message: string;
}

export type TransitionResult =
  | { ok: true; next: MachineState; intents: Intent[] }
  | { ok: false; error: TransitionError };

export const DEFAULT_STEPS = [5, 25, 50, 100] as const;

/** Events that increase exposure — human-only under D4. */
const HUMAN_ONLY: ReadonlySet<RolloutEvent> = new Set(["start", "approve", "finalize", "resume"]);

/** Active states (live traffic on the candidate). */
const EXPOSURE_STATES: ReadonlySet<RolloutState> = new Set(["canary", "ramp", "full"]);

export function createMachine(steps: number[] = [...DEFAULT_STEPS]): MachineState {
  validateSteps(steps);
  return { state: "draft", stepIndex: 0, steps: [...steps], pausedFrom: null };
}

export function validateSteps(steps: number[]): void {
  if (!Array.isArray(steps) || steps.length === 0) {
    throw new Error("steps must be a non-empty array of weights");
  }
  let prev = 0;
  for (const s of steps) {
    if (!Number.isInteger(s) || s <= 0 || s > 100) {
      throw new Error(`invalid step weight ${String(s)}: must be an integer in 1..100`);
    }
    if (s <= prev) {
      throw new Error("steps must be strictly increasing");
    }
    prev = s;
  }
}

function err(code: TransitionErrorCode, message: string): TransitionResult {
  return { ok: false, error: { code, message } };
}

function ok(next: MachineState, intents: Intent[] = []): TransitionResult {
  return { ok: true, next, intents };
}

function actorName(actor: Actor): string {
  return actor.kind === "human" ? actor.name : "system";
}

/**
 * Apply `event` to `current` on behalf of `actor`. Illegal transitions and D4 violations
 * return typed errors; nothing throws.
 */
export function transition(
  current: MachineState,
  event: RolloutEvent,
  actor: Actor,
): TransitionResult {
  if (actor.kind === "human" && actor.name.trim() === "") {
    return err("forbidden_actor", "human actor requires a name");
  }
  if (HUMAN_ONLY.has(event) && actor.kind !== "human") {
    return err(
      "forbidden_actor",
      `event "${event}" increases exposure and requires a human actor (D4); got ${actorName(actor)}`,
    );
  }

  const { state, stepIndex, steps } = current;
  const lastIndex = steps.length - 1;

  switch (event) {
    case "start": {
      if (state !== "draft") {
        return err("illegal_transition", `cannot start from state "${state}"`);
      }
      const weight = steps[0]!;
      // A single-step plan goes straight to full: the final step is live.
      const nextState: RolloutState = lastIndex === 0 ? "full" : "canary";
      return ok(
        { state: nextState, stepIndex: 0, steps, pausedFrom: null },
        [{ type: "set_candidate_weight", weight }],
      );
    }

    case "approve": {
      if (state !== "canary" && state !== "ramp") {
        return err(
          "illegal_transition",
          `cannot approve from state "${state}" (only canary/ramp have a next step)`,
        );
      }
      if (stepIndex >= lastIndex) {
        return err("illegal_transition", "already at the final step; finalize instead");
      }
      const nextIndex = stepIndex + 1;
      const nextState: RolloutState = nextIndex === lastIndex ? "full" : "ramp";
      return ok(
        { state: nextState, stepIndex: nextIndex, steps, pausedFrom: null },
        [{ type: "set_candidate_weight", weight: steps[nextIndex]! }],
      );
    }

    case "finalize": {
      if (state !== "full") {
        return err("illegal_transition", `cannot finalize from state "${state}" (must be full)`);
      }
      return ok({ state: "done", stepIndex, steps, pausedFrom: null }, [{ type: "finalize" }]);
    }

    case "pause": {
      if (!EXPOSURE_STATES.has(state)) {
        return err("illegal_transition", `cannot pause from state "${state}"`);
      }
      return ok({ state: "paused", stepIndex, steps, pausedFrom: state });
    }

    case "resume": {
      if (state !== "paused" || current.pausedFrom === null) {
        return err("illegal_transition", `cannot resume from state "${state}"`);
      }
      // Resume restores the previous exposure; the weight never changed, so no intent.
      return ok({ state: current.pausedFrom, stepIndex, steps, pausedFrom: null });
    }

    case "breach":
    case "manual_rollback": {
      if (!EXPOSURE_STATES.has(state) && state !== "paused") {
        return err("illegal_transition", `cannot roll back from state "${state}"`);
      }
      return ok({ state: "rolled_back", stepIndex, steps, pausedFrom: null }, [
        { type: "set_candidate_weight", weight: 0 },
        { type: "health", status: "unhealthy" },
      ]);
    }

    case "resolve": {
      if (state !== "rolled_back") {
        return err("illegal_transition", `cannot resolve from state "${state}"`);
      }
      return ok({ state: "done", stepIndex, steps, pausedFrom: null }, [
        { type: "health", status: "healthy" },
      ]);
    }

    case "cancel": {
      // D4-neutral: abandons a draft (no live exposure) so it can't block a feature forever.
      if (state !== "draft") {
        return err("illegal_transition", `cannot cancel from state "${state}" (draft only)`);
      }
      return ok({ state: "done", stepIndex, steps, pausedFrom: null });
    }
  }
}

/** States the guard loop watches for breaches (candidate has live traffic). */
export function isGuarded(state: RolloutState): boolean {
  return EXPOSURE_STATES.has(state) || state === "paused";
}

/** States that block creating a new rollout on the same feature+environment. */
export function isActive(state: RolloutState): boolean {
  return state === "draft" || isGuarded(state);
}
