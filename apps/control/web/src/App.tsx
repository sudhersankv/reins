import { useCallback, useEffect, useState } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { ApiError, type Environment } from "./api";
import { ConfigDetail } from "./pages/ConfigDetail";
import { ConfigList } from "./pages/ConfigList";
import { Connect } from "./pages/Connect";
import { MOCK, useSession } from "./session";

function ThemeToggle() {
  const [theme, setTheme] = useState<string>(
    () => document.documentElement.dataset.theme ?? "dark",
  );
  const toggle = () => {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("reins.theme", next);
    setTheme(next);
  };
  return (
    <button type="button" className="btn ghost" onClick={toggle} aria-label="Toggle theme">
      {theme === "dark" ? "Light" : "Dark"}
    </button>
  );
}

export default function App() {
  const { session, signOut } = useSession();
  const [envs, setEnvs] = useState<Environment[] | null>(null);
  const [env, setEnv] = useState<string>("Development");
  const [envError, setEnvError] = useState<string | null>(null);
  const navigate = useNavigate();
  const location = useLocation();

  const loadEnvs = useCallback(async () => {
    if (!session) return;
    try {
      const res = await session.api.listEnvironments();
      setEnvs(res.environments);
      setEnvError(null);
      if (res.environments.length > 0 && !res.environments.some((e) => e.name === env)) {
        setEnv(res.environments[0]!.name);
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        signOut();
        return;
      }
      setEnvError(e instanceof Error ? e.message : String(e));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, signOut]);

  useEffect(() => {
    void loadEnvs();
  }, [loadEnvs]);

  if (!session) {
    return (
      <div className="app-shell">
        <Connect />
      </div>
    );
  }

  const onEnvChange = (name: string) => {
    setEnv(name);
    if (location.pathname !== "/") navigate("/");
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          Reins <span className="tag">console{MOCK ? " · mock" : ""}</span>
        </div>
        <div className="env-switcher">
          <label htmlFor="env-select" className="faint text-xs">
            env
          </label>
          <select
            id="env-select"
            value={env}
            onChange={(e) => onEnvChange(e.target.value)}
            disabled={!envs}
          >
            {(envs ?? [{ name: env, key: "" }]).map((e) => (
              <option key={e.name} value={e.name}>
                {e.name}
              </option>
            ))}
          </select>
          {envError ? (
            <span className="text-xs" style={{ color: "var(--breached)" }}>
              {envError}
            </span>
          ) : null}
        </div>
        <div className="spacer" />
        {session.role === "viewer" && (
          <span className="pill approaching" data-testid="viewer-badge" title="read-only access">
            read-only demo access
          </span>
        )}
        <span className="muted text-sm">
          signed in as <strong className="mono">{session.creds.actor}</strong>
        </span>
        <ThemeToggle />
        {!MOCK && (
          <button type="button" className="btn ghost" onClick={signOut}>
            Sign out
          </button>
        )}
      </header>
      <Routes>
        <Route path="/" element={<ConfigList env={env} />} />
        <Route path="/configs/:feature" element={<ConfigDetail env={env} />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </div>
  );
}
