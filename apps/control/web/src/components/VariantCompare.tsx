import type { GuardrailThresholds, Rollout, VariantWithStats } from "../api";
import { fmtCost, fmtInt, fmtMs, fmtParams, fmtRate, fmtScore } from "../lib/format";
import {
  costDelta,
  errorRateDelta,
  latencyDelta,
  overallStatus,
  qualityDelta,
  type MetricDelta,
} from "../lib/guardrail";

function ConfigRows({ variant }: { variant: VariantWithStats }) {
  const v = variant.value.ok ? variant.value.value : null;
  return (
    <>
      <div className="kv">
        <dt>model</dt>
        <dd className="mono">{v?.model ?? "—"}</dd>
      </div>
      <div className="kv">
        <dt>prompt</dt>
        <dd className="mono">{v?.prompt ?? "—"}</dd>
      </div>
      <div className="kv">
        <dt>params</dt>
        <dd className="mono text-xs">{v ? fmtParams(v.params) : "—"}</dd>
      </div>
      {!variant.value.ok && (
        <div className="kv">
          <dt style={{ color: "var(--breached)" }}>invalid value</dt>
          <dd className="mono text-xs">{variant.value.error}</dd>
        </div>
      )}
    </>
  );
}

function StatRows({
  variant,
  deltas,
  thresholds,
}: {
  variant: VariantWithStats;
  deltas?: { quality: MetricDelta; error: MetricDelta; latency: MetricDelta; cost: MetricDelta };
  thresholds?: GuardrailThresholds;
}) {
  void thresholds;
  const s = variant.stats;
  const deltaBadge = (d: MetricDelta | undefined) =>
    deltas && d ? (
      <>
        <span className={`metric-delta ${d.status}`} data-testid={`delta-${d.status}`}>
          {d.label}
        </span>{" "}
        <span className="threshold-note">{d.thresholdLabel}</span>
      </>
    ) : null;
  return (
    <>
      <div className="kv">
        <dt>traffic weight</dt>
        <dd className="num">{variant.weight}%</dd>
      </div>
      <div className="kv">
        <dt>runs (window)</dt>
        <dd className="num">
          {fmtInt(s.runs)}
          <span className="threshold-note">{fmtInt(s.scoredRuns)} scored</span>
        </dd>
      </div>
      <div className="kv">
        <dt>mean quality</dt>
        <dd>
          <span className="num">{fmtScore(s.meanScore)}</span> {deltaBadge(deltas?.quality)}
        </dd>
      </div>
      <div className="kv">
        <dt>p95 latency</dt>
        <dd>
          <span className="num">{fmtMs(s.p95LatencyMs)}</span> {deltaBadge(deltas?.latency)}
        </dd>
      </div>
      <div className="kv">
        <dt>mean cost / run</dt>
        <dd>
          <span className="num">{fmtCost(s.meanCostUsd)}</span> {deltaBadge(deltas?.cost)}
        </dd>
      </div>
      <div className="kv">
        <dt>error rate</dt>
        <dd>
          <span className="num">{fmtRate(s.errorRate)}</span> {deltaBadge(deltas?.error)}
        </dd>
      </div>
    </>
  );
}

function modelShort(variant: VariantWithStats): string | null {
  if (!variant.value.ok) return null;
  const model = variant.value.value.model;
  const slash = model.lastIndexOf("/");
  return slash >= 0 ? model.slice(slash + 1) : model;
}

/**
 * The hero panel: control vs candidate side by side. Candidate metrics carry
 * deltas coloured by the guardrail rule (within / approaching / breached),
 * with the threshold next to each metric. With NO active rollout there is no
 * candidate framing: every variant is shown separately.
 */
export function VariantCompare({
  variants,
  rollout,
}: {
  variants: VariantWithStats[];
  rollout: Rollout | null;
}) {
  // No active rollout → no candidate framing; show every variant on its own card so
  // non-control variants aren't silently lumped into the control-arm comparison.
  if (!rollout) {
    return (
      <div className="compare">
        {variants.map((v) => (
          <section
            key={v.key}
            className={`variant-card ${v.key === "control" ? "control" : ""}`}
            aria-label={`${v.key} variant`}
            data-testid={`variant-card-${v.key}`}
          >
            <header>
              <span className="vkey">
                {v.key}
                {modelShort(v) ? ` · ${modelShort(v)}` : ""}
              </span>
              <span className="num muted">{v.weight}%</span>
            </header>
            <dl>
              <ConfigRows variant={v} />
              <StatRows variant={v} />
            </dl>
          </section>
        ))}
      </div>
    );
  }

  const control = variants.find((v) => v.key === "control") ?? variants[0];
  const candidateKey = rollout.candidateKey;
  const candidate = variants.find((v) => v.key === candidateKey);

  if (!control) return null;

  let deltas:
    | { quality: MetricDelta; error: MetricDelta; latency: MetricDelta; cost: MetricDelta }
    | undefined;
  let candidateStatus: "breached" | "approaching" | "" = "";
  if (candidate && rollout) {
    const t = rollout.thresholds;
    deltas = {
      quality: qualityDelta(control.stats, candidate.stats, t),
      error: errorRateDelta(control.stats, candidate.stats, t),
      latency: latencyDelta(control.stats, candidate.stats, t),
      cost: costDelta(control.stats, candidate.stats, t),
    };
    const overall = overallStatus([deltas.quality, deltas.error, deltas.latency, deltas.cost]);
    candidateStatus = overall === "breached" ? "breached" : overall === "approaching" ? "approaching" : "";
  }

  return (
    <div className="compare">
      <section className="variant-card control" aria-label="control variant">
        <header>
          <span className="vkey">
            {control.key}
            {modelShort(control) ? ` · ${modelShort(control)}` : ""}
          </span>
          <span className="num muted">{control.weight}%</span>
        </header>
        <dl>
          <ConfigRows variant={control} />
          <StatRows variant={control} />
        </dl>
      </section>
      {candidate ? (
        <section
          className={`variant-card candidate ${candidateStatus}`}
          aria-label="candidate variant"
          data-testid="candidate-card"
        >
          <header>
            <span className="vkey">
              {candidate.key}
              {modelShort(candidate) ? ` · ${modelShort(candidate)}` : ""}
            </span>
            <span className="num">{candidate.weight}%</span>
          </header>
          <dl>
            <ConfigRows variant={candidate} />
            <StatRows variant={candidate} deltas={deltas} thresholds={rollout?.thresholds} />
          </dl>
        </section>
      ) : (
        <section className="variant-card" aria-label="no candidate">
          <header>
            <span className="vkey">no candidate</span>
          </header>
          <p className="muted text-sm" style={{ padding: "var(--space-4)", margin: 0 }}>
            Add a multivariate option in Flagsmith to introduce a candidate, then start a rollout
            below.
          </p>
        </section>
      )}
    </div>
  );
}
