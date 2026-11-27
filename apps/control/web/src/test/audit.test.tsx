import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { AuditEntry } from "../api";
import { auditLabel, AuditTrail, sortAudit } from "../components/AuditTrail";

function entry(id: number, ts: string, action: string, actor = "system"): AuditEntry {
  return {
    id,
    rolloutId: "r-1",
    feature: "ai_guard_demo",
    environment: "Development",
    ts,
    actor,
    action,
    details: {},
  };
}

describe("sortAudit — newest first, never trusting API order", () => {
  it("sorts by ts descending and breaks ties by id", () => {
    const sorted = sortAudit([
      entry(1, "2026-11-27T12:51:00.000Z", "create_rollout"),
      entry(3, "2026-11-27T13:01:00.000Z", "start"),
      entry(2, "2026-11-27T12:59:00.000Z", "set_weight_applied"),
    ]);
    expect(sorted.map((a) => a.action)).toEqual([
      "start",
      "set_weight_applied",
      "create_rollout",
    ]);
  });

  it("renders newest-first in the component", () => {
    render(
      <AuditTrail
        audit={[
          entry(1, "2026-11-27T12:51:00.000Z", "create_rollout", "sudhi"),
          entry(2, "2026-11-27T13:01:00.000Z", "start", "sudhi"),
        ]}
      />,
    );
    const labels = screen.getAllByTitle(/create_rollout|start/).map((el) => el.textContent);
    expect(labels[0]).toBe("Rollout started");
    expect(labels[1]).toBe("Rollout created");
  });
});

describe("auditLabel — human-friendly rendering of the server vocabulary", () => {
  it("maps guard-loop actions", () => {
    expect(auditLabel("breach", "system")).toBe("Guardrail breach");
    expect(auditLabel("rollback_applied", "system")).toBe("Automatic rollback applied");
    expect(auditLabel("rollback_applied", "sudhi")).toBe("Rollback applied");
    expect(auditLabel("set_weight_applied", "system")).toBe("Traffic weight applied");
    expect(auditLabel("side_effect_failed", "system")).toBe("Side effect failed — retrying");
    expect(auditLabel("manual_rollback", "sudhi")).toBe("Manual rollback");
    expect(auditLabel("create_rollout", "sudhi")).toBe("Rollout created");
    expect(auditLabel("start", "sudhi")).toBe("Rollout started");
    expect(auditLabel("approve", "sudhi")).toBe("Next step approved");
    expect(auditLabel("resolve_applied", "system")).toBe("Marked healthy in Flagsmith");
    expect(auditLabel("finalize_applied", "system")).toBe("Candidate promoted to control");
  });

  it("keeps the raw action in the title attribute", () => {
    render(<AuditTrail audit={[entry(1, "2026-11-27T13:01:00.000Z", "rollback_applied")]} />);
    const el = screen.getByTitle("rollback_applied");
    expect(el.textContent).toBe("Automatic rollback applied");
  });
});

describe("AuditTrail — breach details render the guard's numbers", () => {
  it("reads reasons nested under details.evaluation (real server shape)", () => {
    render(
      <AuditTrail
        audit={[
          {
            ...entry(1, "2026-11-27T13:01:00.000Z", "breach"),
            details: {
              from: "canary",
              to: "rolled_back",
              evaluation: {
                verdict: "breach",
                reasons: [
                  {
                    rule: "quality",
                    message: "quality 0.45 vs 0.88, threshold −0.10",
                    controlValue: 0.88,
                    candidateValue: 0.45,
                    threshold: 0.1,
                  },
                ],
              },
            },
          },
        ]}
      />,
    );
    expect(screen.getByText("quality 0.45 vs 0.88, threshold −0.10")).toBeTruthy();
  });
});
