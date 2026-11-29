import type { ReactNode } from "react";
import type { Evaluation, GuardrailRule, GuardrailThresholds } from "../api";
import { MonoLabel, Panel } from "../design";
import { fmtTime } from "../lib/format";

const RULE_TEXT: Record<GuardrailRule, (t?: GuardrailThresholds) => string> = {
  quality: (t) => `Quality rule: candidate must stay within ${t ? t.qualityDrop.toFixed(2) : "0.10"} of control`,
  error_rate: (t) => `Error rule: at most +${t ? Math.round(t.errorRateIncrease * 100) : 5} pts over control`,
  latency: (t) => `Latency rule: p95 at most ×${t?.latencyMultiplier ?? 1.5} control`,
  cost: (t) => `Cost rule: at most ×${t?.costMultiplier ?? 1.3} control per answer`,
  min_runs: (t) => `Evidence rule: ${t?.minScoredRuns ?? 30} scored answers per side before any verdict`,
};

/**
 * The guard's verdict, verbatim. Reason lines carry the numbers that caused
 * them ("quality 0.45 vs 0.88, threshold −0.10") and are rendered as-is.
 * After a rollback the verdict stays on the incident, labelled with when the
 * guard recorded it.
 */
export function VerdictPanel({
  evaluation,
  atRollback = false,
  thresholds,
  children,
}: {
  evaluation: Evaluation | null;
  /** True when the rollout is rolled_back: the verdict is the incident's, not a live one. */
  atRollback?: boolean;
  thresholds?: GuardrailThresholds;
  /** Closing note: what Reins did or will do. */
  children?: ReactNode;
}) {
  if (!evaluation) {
    return (
      <Panel solid className="verdict insufficient_data" data-testid="verdict-none">
        <MonoLabel>Guard verdict</MonoLabel>
        <div className="verdict-word">No active rollout</div>
        <p className="r-caption" style={{ margin: 0 }}>
          The guard compares candidate and control every 30 s once a rollout is running.
        </p>
      </Panel>
    );
  }
  const word =
    evaluation.verdict === "insufficient_data"
      ? "Collecting evidence"
      : evaluation.verdict === "healthy"
        ? "Healthy"
        : "Guardrail breach";
  const rules = [...new Set(evaluation.reasons.map((r) => r.rule))];
  return (
    <Panel solid className={`verdict ${evaluation.verdict}`} data-testid={`verdict-${evaluation.verdict}`}>
      <MonoLabel>Guard verdict</MonoLabel>
      <div className="verdict-word">{word}</div>
      {atRollback && (
        <p className="r-caption" style={{ margin: 0 }} data-testid="verdict-at-rollback">
          Rolled-back candidate, evaluated on the runs it served
          {evaluation.evaluatedAt ? (
            <>
              {" "}
              · as of <span className="r-num">{fmtTime(evaluation.evaluatedAt)}</span>
            </>
          ) : null}
        </p>
      )}
      {evaluation.verdict === "healthy" && (
        <p className="r-caption" style={{ margin: 0 }}>
          Quality, error rate, p95 latency and cost are all inside their limits.
        </p>
      )}
      {evaluation.reasons.length > 0 && (
        <ul className="reasons">
          {evaluation.reasons.map((r, i) => (
            <li key={i} data-testid="verdict-reason">
              {r.message}
            </li>
          ))}
        </ul>
      )}
      {rules.length > 0 && (
        <ul className="rules">
          {rules.map((r) => (
            <li key={r} className="r-caption">
              {RULE_TEXT[r](thresholds)}
            </li>
          ))}
        </ul>
      )}
      {children && <div className="verdict-after">{children}</div>}
    </Panel>
  );
}
