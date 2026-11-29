import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DEFAULT_THRESHOLDS, type VariantWithStats } from "../api";
import { FlagsmithPanel } from "../components/FlagsmithPanel";
import { GuardInstrument } from "../components/GuardInstrument";

function s(meanScore: number | null, cost = 0.0004, p95 = 400): VariantWithStats["stats"] {
  return { runs: 100, scoredRuns: 100, meanScore, errorRate: 0, p95LatencyMs: p95, meanCostUsd: cost };
}
const t = DEFAULT_THRESHOLDS;

describe("GuardInstrument — control vs candidate on the guardrail scale", () => {
  it("breached quality marks the delta, the threshold and the decisive meter", () => {
    render(
      <GuardInstrument
        reading={{ control: s(0.88), candidate: s(0.45), evaluation: null, source: "live" }}
        thresholds={t}
        windowMinutes={60}
        candidateModel="haiku"
        controlModel="sonnet"
      />,
    );
    expect(screen.getAllByTestId("delta-breached").length).toBeGreaterThan(0);
    expect(screen.getByTestId("candidate-card").dataset.status).toBe("breached");
    expect(screen.getByText("limit −0.10")).toBeTruthy();
    expect(screen.getByTestId("meter-quality").className).toContain("decisive");
  });

  it("healthy candidate shows within deltas and no breach", () => {
    render(
      <GuardInstrument
        reading={{ control: s(0.88), candidate: s(0.86), evaluation: null, source: "live" }}
        thresholds={t}
        windowMinutes={60}
        candidateModel="haiku"
        controlModel="sonnet"
      />,
    );
    expect(screen.getAllByTestId("delta-within").length).toBeGreaterThan(0);
    expect(screen.getByTestId("candidate-card").dataset.status).toBe("within");
  });

  it("says cheaper and faster in words, and names the breach snapshot", () => {
    render(
      <GuardInstrument
        reading={{ control: s(1, 0.0031, 2040), candidate: s(0.14, 0.00031, 1370), evaluation: null, source: "breach" }}
        thresholds={t}
        windowMinutes={60}
        candidateModel="haiku"
        controlModel="sonnet"
      />,
    );
    expect(screen.getByTestId("meter-cost").textContent).toContain("10× cheaper");
    expect(screen.getByTestId("meter-latency").textContent).toContain("1.5× faster");
    expect(screen.getByText(/Snapshot the guard recorded/)).toBeTruthy();
  });
});

describe("FlagsmithPanel — the Flagsmith objects behind the config", () => {
  function v(key: string, weight: number): VariantWithStats {
    return {
      key,
      optionId: key === "control" ? null : 4,
      weight,
      value: { ok: true, value: { reins: 1, variant: key, model: `m-${key}`, prompt: `${key}@1`, params: {} } },
      rawValue: "{}",
      stats: s(null),
    };
  }
  it("shows every variant with its model, prompt and weight", () => {
    render(
      <FlagsmithPanel
        feature="ai_support_bot"
        enabled
        environment="Development"
        variants={[v("control", 100), v("candidate", 0), v("concise", 0)]}
        health="healthy"
        flagsmithUrl="https://flagsmith.example"
      />,
    );
    expect(screen.getByTestId("variant-card-control").textContent).toContain("m-control");
    expect(screen.getByTestId("variant-card-candidate")).toBeTruthy();
    expect(screen.getByTestId("variant-card-concise").textContent).toContain("concise@1");
    expect(screen.getByTestId("health-healthy").textContent).toContain("Feature Health");
    expect(screen.getByText(/Open in Flagsmith/)).toBeTruthy();
  });
});
