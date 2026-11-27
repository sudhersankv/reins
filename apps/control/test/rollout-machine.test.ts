import { describe, expect, it } from "vitest";
import {
  createMachine,
  isActive,
  isGuarded,
  transition,
  validateSteps,
  type Actor,
  type MachineState,
} from "../src/rollout-machine.js";

const human: Actor = { kind: "human", name: "ada" };
const system: Actor = { kind: "system" };

function at(state: MachineState["state"], stepIndex = 0, steps = [5, 25, 50, 100]): MachineState {
  return { state, stepIndex, steps, pausedFrom: null };
}

describe("validateSteps", () => {
  it("rejects empty, non-integer, out-of-range and non-increasing steps", () => {
    expect(() => validateSteps([])).toThrow();
    expect(() => validateSteps([0])).toThrow();
    expect(() => validateSteps([101])).toThrow();
    expect(() => validateSteps([5.5])).toThrow();
    expect(() => validateSteps([25, 25])).toThrow();
    expect(() => validateSteps([50, 25])).toThrow();
    expect(() => validateSteps([5, 25, 50, 100])).not.toThrow();
  });
});

describe("happy path: draft → done", () => {
  it("walks canary → ramp → ramp → full → done with weight intents", () => {
    let s = createMachine();
    expect(s.state).toBe("draft");

    let r = transition(s, "start", human);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.next.state).toBe("canary");
    expect(r.intents).toEqual([{ type: "set_candidate_weight", weight: 5 }]);

    r = transition(r.next, "approve", human);
    expect(r.ok && r.next.state === "ramp" && r.next.stepIndex === 1).toBe(true);
    if (r.ok) expect(r.intents).toEqual([{ type: "set_candidate_weight", weight: 25 }]);

    r = transition(r.ok ? r.next : s, "approve", human);
    expect(r.ok && r.next.state === "ramp" && r.next.stepIndex === 2).toBe(true);
    if (r.ok) expect(r.intents).toEqual([{ type: "set_candidate_weight", weight: 50 }]);

    r = transition(r.ok ? r.next : s, "approve", human);
    expect(r.ok && r.next.state === "full" && r.next.stepIndex === 3).toBe(true);
    if (r.ok) expect(r.intents).toEqual([{ type: "set_candidate_weight", weight: 100 }]);

    r = transition(r.ok ? r.next : s, "finalize", human);
    expect(r.ok && r.next.state === "done").toBe(true);
    if (r.ok) expect(r.intents).toEqual([{ type: "finalize" }]);
  });

  it("single-step plan goes straight to full (experiment mode)", () => {
    const r = transition(at("draft", 0, [50]), "start", human);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.next.state).toBe("full");
    expect(r.intents).toEqual([{ type: "set_candidate_weight", weight: 50 }]);
    const f = transition(r.next, "finalize", human);
    expect(f.ok && f.next.state === "done").toBe(true);
  });
});

describe("D4 actor rules", () => {
  it("start, approve, finalize, resume are human-only", () => {
    for (const [state, event] of [
      ["draft", "start"],
      ["canary", "approve"],
      ["full", "finalize"],
    ] as const) {
      const r = transition(at(state, state === "full" ? 3 : 0), event, system);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe("forbidden_actor");
    }
    const paused: MachineState = { ...at("paused"), pausedFrom: "canary" };
    const r = transition(paused, "resume", system);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("forbidden_actor");
  });

  it("breach, pause, manual_rollback are allowed for the system", () => {
    for (const event of ["breach", "pause", "manual_rollback"] as const) {
      const r = transition(at("ramp", 1), event, system);
      expect(r.ok).toBe(true);
    }
  });

  it("breach, pause, manual_rollback are also allowed for humans", () => {
    for (const event of ["breach", "pause", "manual_rollback"] as const) {
      const r = transition(at("canary"), event, human);
      expect(r.ok).toBe(true);
    }
  });

  it("human actors need a name", () => {
    const r = transition(at("draft"), "start", { kind: "human", name: "  " });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("forbidden_actor");
  });
});

describe("pause / resume", () => {
  it("pause remembers the previous state, resume returns to it", () => {
    const p = transition(at("ramp", 2), "pause", system);
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.next.state).toBe("paused");
    expect(p.next.pausedFrom).toBe("ramp");
    expect(p.intents).toEqual([]); // exposure unchanged

    const r = transition(p.next, "resume", human);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.next.state).toBe("ramp");
    expect(r.next.stepIndex).toBe(2);
    expect(r.intents).toEqual([]);
  });

  it("cannot pause from draft/done/rolled_back/paused", () => {
    for (const state of ["draft", "done", "rolled_back", "paused"] as const) {
      const r = transition(at(state), "pause", human);
      expect(r.ok).toBe(false);
    }
  });

  it("cannot resume unless paused", () => {
    const r = transition(at("canary"), "resume", human);
    expect(r.ok).toBe(false);
  });
});

describe("breach / rollback", () => {
  it("breach from any active state rolls back with weight 0 + unhealthy intents", () => {
    for (const state of ["canary", "ramp", "full", "paused"] as const) {
      const machine: MachineState = { ...at(state, 1), pausedFrom: state === "paused" ? "ramp" : null };
      const r = transition(machine, "breach", system);
      expect(r.ok).toBe(true);
      if (!r.ok) continue;
      expect(r.next.state).toBe("rolled_back");
      expect(r.next.pausedFrom).toBe(null);
      expect(r.intents).toEqual([
        { type: "set_candidate_weight", weight: 0 },
        { type: "health", status: "unhealthy" },
      ]);
    }
  });

  it("cannot breach or roll back from draft/done/rolled_back", () => {
    for (const state of ["draft", "done", "rolled_back"] as const) {
      for (const event of ["breach", "manual_rollback"] as const) {
        expect(transition(at(state), event, system).ok).toBe(false);
      }
    }
  });

  it("resolve closes a rolled_back rollout with a healthy intent", () => {
    const r = transition(at("rolled_back"), "resolve", human);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.next.state).toBe("done");
    expect(r.intents).toEqual([{ type: "health", status: "healthy" }]);
  });

  it("resolve is rejected from other states", () => {
    for (const state of ["draft", "canary", "full", "done"] as const) {
      expect(transition(at(state), "resolve", human).ok).toBe(false);
    }
  });
});

describe("illegal transitions", () => {
  it("rejects nonsensical events with typed errors", () => {
    const cases: [MachineState, Parameters<typeof transition>[1]][] = [
      [at("canary"), "start"],
      [at("draft"), "approve"],
      [at("canary"), "finalize"],
      [at("done"), "start"],
      [at("rolled_back"), "approve"],
    ];
    for (const [machine, event] of cases) {
      const r = transition(machine, event, human);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe("illegal_transition");
    }
  });

  it("approve at the last step says finalize instead", () => {
    const machine = at("ramp", 3); // stepIndex already on the last step
    const r = transition(machine, "approve", human);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toContain("finalize");
  });
});

describe("state guards", () => {
  it("isGuarded covers live-traffic states, isActive also covers draft", () => {
    expect(isGuarded("canary")).toBe(true);
    expect(isGuarded("paused")).toBe(true);
    expect(isGuarded("draft")).toBe(false);
    expect(isGuarded("rolled_back")).toBe(false);
    expect(isActive("draft")).toBe(true);
    expect(isActive("full")).toBe(true);
    expect(isActive("done")).toBe(false);
  });
});

describe("cancel (L3)", () => {
  it("draft → done with no intents, human or system (D4-neutral)", () => {
    for (const actor of [human, system]) {
      const r = transition(at("draft"), "cancel", actor);
      expect(r.ok).toBe(true);
      if (!r.ok) continue;
      expect(r.next.state).toBe("done");
      expect(r.intents).toEqual([]);
    }
  });

  it("cannot cancel anything that has live or finished exposure", () => {
    for (const state of ["canary", "ramp", "full", "paused", "rolled_back", "done"] as const) {
      const r = transition(at(state), "cancel", human);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe("illegal_transition");
    }
  });
});
