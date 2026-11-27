import { useState, type FormEvent } from "react";
import { useSession } from "../session";

/**
 * Connect screen: base URL (defaults to same origin), admin token, and the
 * operator's name — required because every mutating call records an actor (D4).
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
      setError("Your name is required — every change is recorded under it (D4).");
      return;
    }
    if (token.trim() === "") {
      setError("Admin token is required.");
      return;
    }
    signIn({ baseUrl: baseUrl.trim() || window.location.origin, token: token.trim(), actor: name });
  };

  return (
    <main className="page">
      <form className="connect-card panel" onSubmit={submit}>
        <div>
          <h1 className="page-title">Reins console</h1>
          <p className="page-sub" style={{ marginBottom: 0 }}>
            Runtime control for AI agents on self-hosted Flagsmith.
          </p>
        </div>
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
          Admin token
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
          Your name (recorded in the audit trail)
          <input
            type="text"
            value={actor}
            onChange={(e) => setActor(e.target.value)}
            placeholder="e.g. sudhi"
          />
        </label>
        {error ? (
          <p className="text-sm" role="alert" style={{ color: "var(--breached)", margin: 0 }}>
            {error}
          </p>
        ) : null}
        <button type="submit" className="btn primary">
          Connect
        </button>
      </form>
    </main>
  );
}
