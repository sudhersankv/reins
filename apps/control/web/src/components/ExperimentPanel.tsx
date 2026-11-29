import { useEffect, useState } from "react";
import { ApiError, type ExperimentResults, type Rollout } from "../api";
import { MonoLabel, Panel } from "../design";
import { useSession } from "../session";

function renderUnknown(label: string, value: unknown) {
  return (
    <details style={{ marginTop: "var(--space-2)" }}>
      <summary className="text-xs muted" style={{ cursor: "pointer" }}>
        {label} (raw)
      </summary>
      <pre
        className="mono text-xs"
        style={{ overflow: "auto", maxHeight: 220, margin: "var(--space-2) 0 0" }}
      >
        {JSON.stringify(value, null, 2)}
      </pre>
    </details>
  );
}

/**
 * Flagsmith's own experiment results (win probability / lift) next to Reins'
 * guardrail metrics. Rendered defensively — the proxied shape varies by
 * Flagsmith version, so unknown fields fall back to collapsible raw JSON.
 */
export function ExperimentPanel({ rollout }: { rollout: Rollout }) {
  const { session } = useSession();
  const [data, setData] = useState<ExperimentResults | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!session || rollout.mode !== "experiment") return;
    let cancelled = false;
    const load = async () => {
      try {
        const res = await session.api.getExperimentResults(rollout.id);
        if (!cancelled) {
          setData(res);
          setError(null);
        }
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
        }
      }
    };
    void load();
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, 10_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [session, rollout.id, rollout.mode]);

  if (rollout.mode !== "experiment") return null;

  const exposures =
    data?.exposures && typeof data.exposures === "object"
      ? Object.entries(data.exposures as Record<string, unknown>).filter(
          ([, v]) => typeof v === "number",
        )
      : [];
  const results = data?.results && typeof data.results === "object"
    ? (data.results as Record<string, unknown>)
    : null;
  const winProb = results?.["win_probability"];
  const lift = results?.["lift"];

  return (
    <Panel as="section" className="experiment-panel" aria-label="experiment results">
      <header className="panel-head"><MonoLabel>Flagsmith experiment #{data?.experimentId ?? rollout.experimentId}</MonoLabel></header>
      {error ? (
        <div className="error-box" role="alert">
          {error}
        </div>
      ) : !data ? (
        <p className="muted text-sm">Loading experiment results…</p>
      ) : (
        <>
          <div className="header-row text-sm" style={{ marginBottom: "var(--space-3)" }}>
            <span>
              status <strong className="mono">{data.status}</strong>
            </span>
            {typeof winProb === "number" && (
              <span>
                win probability <strong className="num">{winProb.toFixed(2)}</strong>
              </span>
            )}
            {typeof lift === "number" && (
              <span>
                lift <strong className="num">{(lift * 100).toFixed(1)}%</strong>
              </span>
            )}
          </div>
          {exposures.length > 0 && (
            <table className="data" style={{ marginBottom: "var(--space-3)" }}>
              <thead>
                <tr>
                  <th>Variant</th>
                  <th className="num">Exposures</th>
                </tr>
              </thead>
              <tbody>
                {exposures.map(([k, v]) => (
                  <tr key={k}>
                    <td className="mono">{k}</td>
                    <td className="num">{Number(v).toLocaleString("en-US")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {results && renderUnknown("Flagsmith results payload", results)}
        </>
      )}
    </Panel>
  );
}
