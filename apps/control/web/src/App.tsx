import { useCallback, useEffect, useState } from "react";
import { Link, Navigate, Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import { ApiError, type Environment } from "./api";
import { ReinsMark } from "./design";
import Landing from "./landing/Landing";
import { ConfigDetail } from "./pages/ConfigDetail";
import { ConfigList } from "./pages/ConfigList";
import { Connect } from "./pages/Connect";
import { DEMO_VIEWER_TOKEN, MOCK, useSession } from "./session";

function ConsoleNav({
  envs,
  env,
  onEnvChange,
  envError,
}: {
  envs: Environment[] | null;
  env: string;
  onEnvChange: (name: string) => void;
  envError: string | null;
}) {
  const { session, signOut } = useSession();
  return (
    <div className="nav-wrap">
      <nav className="capsule-nav" aria-label="console">
        <Link to="/" className="nav-mark r-nav-link" aria-label="Reins home">
          <ReinsMark size={16} /> Reins
        </Link>
        <Link to="/" className="nav-link r-nav-link">
          Overview
        </Link>
        <Link to="/console" className="nav-link r-nav-link is-active">
          AI configs
        </Link>
        <span className="spacer" />
        {session && (
          <label className="env-switch r-nav-link">
            <span className="r-axis">env</span>
            <select value={env} onChange={(e) => onEnvChange(e.target.value)} disabled={!envs} aria-label="environment">
              {(envs ?? [{ name: env, key: "" }]).map((e) => (
                <option key={e.name} value={e.name}>
                  {e.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {envError && <span className="r-axis" style={{ color: "var(--r-coral)" }}>{envError}</span>}
        {session?.role === "viewer" && (
          <span className="r-pill r-pill--warn" data-testid="viewer-badge" title="read-only access">
            read-only demo access
          </span>
        )}
        {session && (
          <span className="r-nav-link nav-actor">
            as <strong>{session.creds.actor}</strong>
            {MOCK ? " · mock" : ""}
          </span>
        )}
        {session && !MOCK && (
          <button type="button" className="r-btn r-btn--ghost r-btn--sm nav-signout" onClick={signOut}>
            Sign out
          </button>
        )}
      </nav>
    </div>
  );
}

function LegacyConfigRedirect() {
  const { feature = "" } = useParams();
  return <Navigate to={`/console/${encodeURIComponent(feature)}`} replace />;
}

function ConsoleRoutes() {
  const { session, signIn, signOut } = useSession();
  const [envs, setEnvs] = useState<Environment[] | null>(null);
  const [env, setEnv] = useState<string>("Development");
  const [envError, setEnvError] = useState<string | null>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const wantsDemo = new URLSearchParams(location.search).get("demo") === "1";

  // `#/console?demo=1`: connect read-only with the public viewer token, actor "judge".
  useEffect(() => {
    if (!wantsDemo || MOCK || DEMO_VIEWER_TOKEN === "") return;
    if (session && session.creds.token === DEMO_VIEWER_TOKEN) return;
    signIn({ baseUrl: window.location.origin, token: DEMO_VIEWER_TOKEN, actor: "judge" });
  }, [wantsDemo, session, signIn]);

  const loadEnvs = useCallback(async () => {
    if (!session) return;
    try {
      const res = await session.api.listEnvironments();
      setEnvs(res.environments);
      setEnvError(null);
      setEnv((cur) =>
        res.environments.length > 0 && !res.environments.some((e) => e.name === cur) ? res.environments[0]!.name : cur,
      );
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        signOut();
        return;
      }
      setEnvError(e instanceof Error ? e.message : String(e));
    }
  }, [session, signOut]);

  useEffect(() => {
    void loadEnvs();
  }, [loadEnvs]);

  const onEnvChange = (name: string) => {
    setEnv(name);
    if (location.pathname !== "/console") navigate("/console");
  };

  return (
    <div className="console-shell">
      <ConsoleNav envs={envs} env={env} onEnvChange={onEnvChange} envError={envError} />
      {!session ? (
        <Connect />
      ) : (
        <Routes>
          <Route index element={<ConfigList env={env} />} />
          <Route path="connect" element={<Connect />} />
          <Route path=":feature" element={<ConfigDetail env={env} />} />
        </Routes>
      )}
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/console/*" element={<ConsoleRoutes />} />
      <Route path="/configs/:feature" element={<LegacyConfigRedirect />} />
      <Route path="/configs" element={<Navigate to="/console" replace />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
