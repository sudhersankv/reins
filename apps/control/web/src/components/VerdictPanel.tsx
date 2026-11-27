import type { Evaluation } from "../api";

/**
 * The guard's verdict, verbatim. Reason lines carry the numbers that caused
 * them ("quality 0.45 vs 0.88, threshold −0.10") and are rendered as-is —
 * they are the explanation judges need to read in 3 seconds.
 */
export function VerdictPanel({ evaluation }: { evaluation: Evaluation | null }) {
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
