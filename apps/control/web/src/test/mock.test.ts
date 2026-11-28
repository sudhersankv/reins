import { describe, expect, it } from "vitest";
import { createMockApi } from "../mock";

describe("mock mode — scripted demo follows control-api.md shapes", () => {
  it("walks canary → quality drop → breach → system rollback over poll ticks", async () => {
    const api = createMockApi();

    const first = await api.getConfig("ai_guard_demo", "Development");
    expect(first.rollout?.state).toBe("canary");
    expect(first.rollout?.currentWeight).toBe(5);
    expect(first.variants.map((v) => v.key)).toEqual(["control", "candidate"]);
    expect(first.evaluation?.verdict).toBe("insufficient_data");
    expect(first.evaluation?.reasons[0]?.message).toMatch(/runs in window/);

    // Ticks 2–7: enough data, quality sliding but the guard hasn't fired yet.
    for (let i = 0; i < 6; i++) await api.getConfig("ai_guard_demo", "Development");

    // Tick 8: breach threshold crossed — the guard fires the rollback itself.
    const after = await api.getConfig("ai_guard_demo", "Development");
    expect(after.rollout?.state).toBe("rolled_back");
    expect(after.rollout?.currentWeight).toBe(0);
    expect(after.evaluation?.verdict).toBe("breach");
    expect(after.evaluation?.reasons[0]?.message).toMatch(/quality 0\.\d+ vs 0\.88/);
    const candidate = after.variants.find((v) => v.key === "candidate");
    expect(candidate?.weight).toBe(0);
    const actions = after.audit.map((a) => `${a.actor}:${a.action}`);
    expect(actions).toContain("system:breach");
    expect(actions).toContain("system:rollback_applied");
  });

  it("list reflects the unhealthy feature after rollback", async () => {
    const api = createMockApi();
    for (let i = 0; i < 8; i++) await api.getConfig("ai_guard_demo", "Development");
    const list = await api.listConfigs("Development");
    const demo = list.configs.find((c) => c.name === "ai_guard_demo");
    expect(demo?.health).toBe("unhealthy");
    expect(demo?.rollout?.state).toBe("rolled_back");
    expect(demo?.rolloutActive).toBe(false);
  });

  it("supports the full action vocabulary for click-through demos", async () => {
    const api = createMockApi();
    const created = await api.createRollout("ai_support_bot", {
      env: "Development",
      candidateKey: "candidate",
    });
    expect(created.rollout.state).toBe("draft");
    const started = await api.rolloutAction(created.rollout.id, "start");
    expect(started.rollout.state).toBe("canary");
    expect(started.rollout.currentWeight).toBe(5);
    const approved = await api.rolloutAction(created.rollout.id, "approve");
    expect(approved.rollout.state).toBe("ramp");
    expect(approved.rollout.currentWeight).toBe(25);
    const paused = await api.rolloutAction(created.rollout.id, "pause");
    expect(paused.rollout.state).toBe("paused");
    const rb = await api.rolloutAction(created.rollout.id, "rollback");
    expect(rb.rollout.state).toBe("rolled_back");
  });
});
