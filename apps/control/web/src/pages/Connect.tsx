import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { MonoLabel, Panel } from "../design";
import { DEMO_VIEWER_TOKEN, useSession } from "../session";

/**
 * Connect screen: base URL (defaults to same origin), token, and the
 * operator's name. The name is required because every mutating call records
 * an actor (D4).
 */
export function Connect() {
  const { signIn } = useSession();
  const [baseUrl, setBaseUrl] = useState<string>(() => window.location.origin);
  const [token, setToken] = useState("");
  const [actor, setActor] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const name = actor.trim();
    if (name === "") {
      setError("Enter your name. Every change is recorded under it.");
      return;
    }
    if (token.trim() === "") {
      setError("Enter the admin or viewer token.");
      return;
    }
    signIn({ baseUrl: baseUrl.trim() || window.location.origin, token: token.trim(), actor: name });
  };

  return (
    <main className="console-page connect-page">
      <Panel as="section" solid className="connect-card">
        <form onSubmit={submit}>
          <MonoLabel>Connect</MonoLabel>
          <h1 className="r-feature" style={{ margin: "10px 0 6px" }}>
            Open the Reins console
          </h1>
          <p className="r-caption" style={{ margin: "0 0 20px" }}>
            Point it at your control service. Your name goes on every approval and rollback.
          </p>
          {DEMO_VIEWER_TOKEN !== "" && (
            <p className="r-body-sm" style={{ margin: "0 0 20px" }}>
              Just looking? <Link to="/console?demo=1">Open the read-only demo</Link>.
            </p>
          )}
          <label className="field">
            Control service URL
            <input
              type="text"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://reins-control.fly.dev"
              autoComplete="url"
            />
          </label>
          <label className="field">
            Token
            <input
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="REINS_ADMIN_TOKEN"
              autoComplete="current-password"
              autoFocus
            />
          </label>
          <label className="field">
            Your name (recorded in the timeline)
            <input type="text" value={actor} onChange={(e) => setActor(e.target.value)} placeholder="e.g. sudhi" />
          </label>
          {error ? (
            <p className="r-caption" role="alert" style={{ color: "var(--r-coral)", margin: "0 0 12px" }}>
              {error}
            </p>
          ) : null}
          <button type="submit" className="r-btn r-btn--coral">
            Connect
          </button>
        </form>
      </Panel>
    </main>
  );
}
