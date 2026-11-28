import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ApiError, type ConfigSummary } from "../api";
import { SplitBar } from "../components/SplitBar";
import { useSession } from "../session";

function healthPill(health: "healthy" | "unhealthy") {
  return (
    <span className={`pill ${health}`} data-testid={`health-${health}`}>
      {health}
    </span>
  );
}

function Row({ config }: { config: ConfigSummary }) {
  const navigate = useNavigate();
  const control = config.variants.find((v) => v.key === "control");
  const candidate = config.variants.find((v) => v.key !== "control");
  const candWeight = candidate?.weight ?? 0;
  return (
    <tr
      className="clickable"
      onClick={() => navigate(`/configs/${encodeURIComponent(config.name)}`)}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter") navigate(`/configs/${encodeURIComponent(config.name)}`);
      }}
    >
      <td>
        <span className="config-row-name">
          {config.name}
          {!config.enabled && <span className="enabled-off">disabled</span>}
        </span>
      </td>
      <td>{healthPill(config.health)}</td>
      <td style={{ minWidth: 180 }}>
        <SplitBar controlWeight={control?.weight ?? 100} candidateWeight={candWeight} />
      </td>
      <td className="num">{candWeight}%</td>
      <td>
        {config.rollout ? (
          <span
            className={`state-badge ${config.rollout.state}`}
            title={config.rolloutActive ? "candidate has live traffic" : "not live"}
          >
            {config.rollout.state}
          </span>
        ) : (
          <span className="faint">—</span>
        )}
      </td>
      <td className="num faint">{control?.weight ?? 100}%</td>
    </tr>
  );
}

export function ConfigList({ env }: { env: string }) {
  const { session } = useSession();
  const [configs, setConfigs] = useState<ConfigSummary[] | null>(null);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);

  const load = useCallback(async () => {
    if (!session) return;
    try {
      const res = await session.api.listConfigs(env);
      setConfigs(res.configs);
      setError(null);
    } catch (e) {
      setError(
        e instanceof ApiError
          ? { code: e.code, message: e.message }
          : { code: "network", message: e instanceof Error ? e.message : String(e) },
      );
    }
  }, [session, env]);

  useEffect(() => {
    setConfigs(null);
    void load();
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, 3000);
    return () => clearInterval(id);
  }, [load]);

  return (
    <main className="page">
      <h1 className="page-title">AI configs</h1>
      <p className="page-sub">
        Every <span className="mono">ai_*</span> feature in <strong>{env}</strong>, its traffic
        split and guard state.
      </p>
      {error ? (
        <div className="error-box" role="alert">
          {error.message}
          <span className="code">{error.code}</span>
        </div>
      ) : configs === null ? (
        <div className="loading">Loading configs…</div>
      ) : configs.length === 0 ? (
        <div className="empty">
          No <span className="mono">ai_*</span> features in {env}. Create one with the Track 04
          migration skill or the Flagsmith dashboard.
        </div>
      ) : (
        <div className="panel" style={{ padding: 0, overflow: "hidden" }}>
          <table className="data">
            <thead>
              <tr>
                <th>Feature</th>
                <th>Flagsmith health</th>
                <th>Traffic split</th>
                <th className="num">candidate</th>
                <th>Rollout</th>
                <th className="num">control</th>
              </tr>
            </thead>
            <tbody>
              {configs.map((c) => (
                <Row key={c.id} config={c} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs faint" style={{ marginTop: "var(--space-4)" }}>
        Quality numbers per variant live on the config page.{" "}
        <Link to="/">Refreshes every 3 s</Link>.
      </p>
    </main>
  );
}
