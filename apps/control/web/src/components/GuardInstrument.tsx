import type { GuardrailRule, GuardrailThresholds, VariantStats } from "../api";
import { InstrumentShell, MonoLabel } from "../design";
import { fmtCost, fmtInt, fmtMs, fmtRate, fmtScore, fmtTime } from "../lib/format";
import {
  costDelta,
  errorRateDelta,
  latencyDelta,
  qualityDelta,
  type MetricDelta,
} from "../lib/guardrail";
import { fmtTimes, type Reading } from "../lib/story";

interface MetricSpec {
  rule: GuardrailRule;
  label: string;
  cue: string;
  higherIsBetter: boolean;
  value: (s: VariantStats) => number | null;
  fmt: (n: number) => string;
  limit: (control: number, t: GuardrailThresholds) => number;
  delta: (c: VariantStats, k: VariantStats, t: GuardrailThresholds) => MetricDelta;
}

const METRICS: MetricSpec[] = [
  {
    rule: "quality",
    label: "Answer quality",
    cue: "higher is better",
    higherIsBetter: true,
    value: (s) => s.meanScore,
    fmt: (n) => fmtScore(n),
    limit: (c, t) => c - t.qualityDrop,
    delta: qualityDelta,
  },
  {
    rule: "cost",
    label: "Cost per answer",
    cue: "lower is better",
    higherIsBetter: false,
    value: (s) => s.meanCostUsd,
    fmt: (n) => fmtCost(n),
    limit: (c, t) => c * t.costMultiplier,
    delta: costDelta,
  },
  {
    rule: "latency",
    label: "p95 latency",
    cue: "lower is better",
    higherIsBetter: false,
    value: (s) => (s.runs > 0 && s.p95LatencyMs > 0 ? s.p95LatencyMs : null),
    fmt: (n) => fmtMs(n),
    limit: (c, t) => c * t.latencyMultiplier,
    delta: latencyDelta,
  },
  {
    rule: "error_rate",
    label: "Error rate",
    cue: "lower is better",
    higherIsBetter: false,
    value: (s) => (s.runs > 0 ? s.errorRate : null),
    fmt: (n) => fmtRate(n),
    limit: (c, t) => c + t.errorRateIncrease,
    delta: errorRateDelta,
  },
];

const PLOT_H = 150;

/** "10× cheaper", "−0.86, worse", "same" — the candidate's reading in words. */
function comparisonWords(spec: MetricSpec, ctrl: number, cand: number): { text: string; better: boolean | null } {
  if (spec.rule === "quality") {
    const d = cand - ctrl;
    if (Math.abs(d) < 0.005) return { text: "same as control", better: null };
    return { text: `${d > 0 ? "+" : "−"}${Math.abs(d).toFixed(2)} vs control`, better: d > 0 };
  }
  if (spec.rule === "error_rate") {
    const d = (cand - ctrl) * 100;
    if (Math.abs(d) < 0.05) return { text: "same as control", better: null };
    return { text: `${d > 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} pts vs control`, better: d < 0 };
  }
  if (ctrl <= 0 || cand <= 0) return { text: "—", better: null };
  const r = cand / ctrl;
  if (r > 0.95 && r < 1.05) return { text: "same as control", better: null };
  const word = spec.rule === "cost" ? (r < 1 ? "cheaper" : "pricier") : r < 1 ? "faster" : "slower";
  return { text: `${fmtTimes(r < 1 ? 1 / r : r)} ${word}`, better: r < 1 };
}

function Meter({
  spec,
  control,
  candidate,
  thresholds,
  decisive,
}: {
  spec: MetricSpec;
  control: VariantStats;
  candidate: VariantStats;
  thresholds: GuardrailThresholds;
  decisive: boolean;
}) {
  const c = spec.value(control);
  const k = spec.value(candidate);
  const delta = spec.delta(control, candidate, thresholds);
  const limit = c !== null ? spec.limit(c, thresholds) : null;
  const max = Math.max(c ?? 0, k ?? 0, limit ?? 0) * 1.12 || 1;
  const h = (v: number | null) => (v === null ? 0 : Math.max(3, Math.round((v / max) * PLOT_H)));
  const words = c !== null && k !== null ? comparisonWords(spec, c, k) : { text: "not enough data", better: null };
  const verdictWord =
    delta.status === "breached" ? "past the limit" : delta.status === "approaching" ? "near the limit" : words.better === true ? "better" : words.better === false ? "worse" : "";

  return (
    <div className={`meter ${decisive ? "decisive" : ""}`} data-testid={`meter-${spec.rule}`}>
      <div className="meter-head">
        <span className="meter-label">{spec.label}</span>
        <span className="r-axis">{spec.cue}</span>
      </div>
      <div className="meter-reading">
        <span className={`meter-cand r-num ${decisive ? "is-lead" : ""}`}>{k !== null ? spec.fmt(k) : "—"}</span>
        <span className="meter-ctrl r-num">
          control {c !== null ? spec.fmt(c) : "—"}
        </span>
      </div>
      <div className="meter-plot" style={{ height: PLOT_H }}>
        {limit !== null && limit > 0 && (
          <div className="meter-limit" style={{ bottom: Math.round((limit / max) * PLOT_H) }}>
            <span className="r-axis">limit {spec.fmt(limit)}</span>
          </div>
        )}
        <div className="meter-bars">
          <div className="meter-col">
            <span className="meter-bar ctrl" style={{ height: h(c) }} />
            <span className="r-axis">control</span>
          </div>
          <div className="meter-col">
            <span className={`meter-bar cand ${decisive ? "lead" : ""}`} style={{ height: h(k) }} />
            <span className="r-axis">candidate</span>
          </div>
        </div>
      </div>
      <div className="meter-foot">
        <span className={`meter-words ${words.better === true ? "better" : words.better === false ? "worse" : ""} ${decisive ? "decisive" : ""}`}>
          {words.text}
          {verdictWord && <span className="meter-verdict"> · {verdictWord}</span>}
        </span>
        <span className="meter-rule">
          <span className={`metric-delta ${delta.status}`} data-testid={`delta-${delta.status}`}>
            {delta.label}
          </span>
          <span className="threshold-note">{delta.thresholdLabel}</span>
        </span>
      </div>
    </div>
  );
}

/**
 * The comparison instrument: for each guarded metric, control vs candidate on
 * one shared scale with the guardrail limit drawn across it. The rule that
 * fired (or is closest to firing) is the one coral reading.
 */
export function GuardInstrument({
  reading,
  thresholds,
  windowMinutes,
  candidateModel,
  controlModel,
}: {
  reading: Reading;
  thresholds: GuardrailThresholds;
  windowMinutes: number;
  candidateModel: string;
  controlModel: string;
}) {
  const { control, candidate } = reading;
  if (!control || !candidate) {
    return (
      <InstrumentShell>
        <p className="r-body-sm" style={{ color: "var(--r-muted)", margin: 0 }}>
          No candidate to compare yet. Add a variant in Flagsmith and start a rollout.
        </p>
      </InstrumentShell>
    );
  }
  const fired = new Set((reading.evaluation?.reasons ?? []).map((r) => r.rule));
  const deltas = METRICS.map((m) => m.delta(control, candidate, thresholds));
  const breachedIdx = deltas.findIndex((d) => d.status === "breached");
  const firedIdx = METRICS.findIndex((m) => fired.has(m.rule));
  const approachingIdx = deltas.findIndex((d) => d.status === "approaching");
  const decisive = firedIdx >= 0 ? firedIdx : breachedIdx >= 0 ? breachedIdx : approachingIdx;

  return (
    <InstrumentShell
      className="guard-instrument"
      tray={
        <div className="method">
          <MonoLabel size="micro">How we measured</MonoLabel>
          <p className="r-caption" style={{ margin: "4px 0 0" }}>
            {reading.source === "breach" ? (
              <>
                Snapshot the guard recorded when it rolled back
                {reading.at ? <> at <span className="r-num">{fmtTime(reading.at)}</span></> : null}.{" "}
              </>
            ) : (
              <>Last {windowMinutes} min of live traffic. </>
            )}
            Candidate <span className="mono">{candidateModel}</span>: <span className="r-num">{fmtInt(candidate.runs)}</span> answers,{" "}
            <span className="r-num">{fmtInt(candidate.scoredRuns)}</span> scored. Control <span className="mono">{controlModel}</span>:{" "}
            <span className="r-num">{fmtInt(control.runs)}</span> answers, <span className="r-num">{fmtInt(control.scoredRuns)}</span> scored.
            Quality is scored 0–1 by an independent judge model. The guard needs{" "}
            <span className="r-num">{thresholds.minScoredRuns}</span> scored answers per side before it decides.
          </p>
        </div>
      }
    >
      <div className="instrument-title">
        <h2 className="r-tile-title" style={{ margin: 0 }}>
          Candidate vs control
        </h2>
        <span className="r-axis">dashed line = guardrail limit</span>
      </div>
      <div className="meters" data-testid="candidate-card" data-status={breachedIdx >= 0 ? "breached" : "within"}>
        {METRICS.map((m, i) => (
          <Meter key={m.rule} spec={m} control={control} candidate={candidate} thresholds={thresholds} decisive={i === decisive} />
        ))}
      </div>
    </InstrumentShell>
  );
}
