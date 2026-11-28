import type { Evaluation } from "../api";
import { fmtTime } from "../lib/format";

/**
 * The guard's verdict, verbatim. Reason lines carry the numbers that caused
 * them ("quality 0.45 vs 0.88, threshold −0.10") and are rendered as-is —
 * they are the explanation judges need to read in 3 seconds. After a rollback
 * the verdict stays on the incident, labelled "at rollback" (evaluatedAt).
 */
export function VerdictPanel({
  evaluation,
  atRollback = false,
}: {
  evaluation: Evaluation | null;
  /** True when the rollout is rolled_back: the verdict is the incident's, not a live one. */
  atRollback?: boolean;
}) {
  if (!evaluation) {
    return (
      <div className="verdict insufficient_data" data-testid="verdict-none">
        <div className="verdict-word">No active rollout</div>
        <p className="muted text-sm" style={{ marginBottom: 0 }}>
          The guard evaluates the candidate against the control once a rollout is running.
        </p>
      </div>
    );
  }
  const word =
    evaluation.verdict === "insufficient_data"
      ? "Gathering data"
      : evaluation.verdict === "healthy"
        ? "Healthy"
        : "Guardrail breach";
  return (
    <div className={`verdict ${evaluation.verdict}`} data-testid={`verdict-${evaluation.verdict}`}>
      <div className="verdict-word">{word}</div>
      {atRollback && (
        <p
          className="text-xs"
          style={{ margin: "var(--space-1) 0 0", color: "var(--muted)" }}
          data-testid="verdict-at-rollback"
        >
          Rolled-back candidate, still evaluated on its recorded runs
          {evaluation.evaluatedAt ? (
            <>
              {" "}
              — as of <span className="num">{fmtTime(evaluation.evaluatedAt)}</span>
            </>
          ) : null}
        </p>
      )}
      {evaluation.verdict === "healthy" && (
        <p className="muted text-sm" style={{ marginBottom: 0 }}>
          Quality, error rate, p95 latency and cost are all within thresholds.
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
    </div>
  );
}
