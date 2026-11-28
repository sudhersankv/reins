import { useState, type FormEvent } from "react";
import {
  DEFAULT_THRESHOLDS,
  type Rollout,
  type RolloutAction,
  type VariantWithStats,
} from "../api";
import { actionLabel, confirmCopy, legalActions, needsConfirm, type ConfirmCopy } from "../lib/actions";
import { ConfirmDialog } from "./ConfirmDialog";

function Stepper({ rollout }: { rollout: Rollout }) {
  if (rollout.mode === "experiment") {
    return (
      <p className="muted text-sm" style={{ margin: "var(--space-2) 0 var(--space-3)" }}>
        Flagsmith experiment #{rollout.experimentId} at a fixed{" "}
        <span className="num">{rollout.steps[0]}%</span> candidate split.
      </p>
    );
  }
  const stopped = rollout.state === "rolled_back";
  return (
    <div className="stepper" aria-label="rollout steps">
      {rollout.steps.map((pct, i) => {
        const cls =
          rollout.state === "done"
            ? "past"
            : i < rollout.stepIndex
              ? "past"
              : i === rollout.stepIndex && rollout.state !== "draft"
                ? stopped
                  ? "stopped"
                  : "current"
                : "";
        return (
          <div className={`step ${cls}`} key={pct}>
            {i > 0 && <div className="bar" />}
            <div className="dot" />
            <span className="pct">{pct}%</span>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Rollout panel: stepper, state badge and exactly the actions legal in the
 * current state (D4 mirrored from the server machine). Exposure-increasing
 * actions confirm with exact before→after numbers; rollback confirms too.
 */
export function RolloutControls({
  rollout,
  environment,
  actor,
  busy,
  onAction,
  readOnly = false,
  driftDiffs,
}: {
  rollout: Rollout;
  environment: string;
  actor: string;
  busy: boolean;
  onAction: (action: RolloutAction) => Promise<void>;
  /** Viewer sessions (read-only demo access): every action is disabled. */
  readOnly?: boolean;
  /** When paused by drift detection: the outside-change diff (from the audit trail). */
  driftDiffs?: string[];
}) {
  const [pending, setPending] = useState<{ action: RolloutAction; copy: ConfirmCopy } | null>(null);

  const actions = legalActions(rollout.state, rollout.stepIndex, rollout.steps);
  const ask = (action: RolloutAction) => {
    if (needsConfirm(action)) {
      setPending({ action, copy: confirmCopy(action, rollout, environment) });
    } else {
      void onAction(action);
    }
  };

  return (
    <div className="panel" data-testid="rollout-controls">
      <div className="header-row">
        <h2 className="section-title" style={{ margin: 0 }}>
          Rollout{rollout.mode === "experiment" ? " · experiment" : ""}
        </h2>
        <span className={`state-badge ${rollout.state}`} data-testid="rollout-state">
          {rollout.state}
        </span>
        {rollout.pendingAction && (
          <span className="pill approaching">applying {rollout.pendingAction}…</span>
        )}
        {rollout.lastError && (
          <span className="text-xs" style={{ color: "var(--breached)" }}>
            {rollout.lastError}
          </span>
        )}
        <div className="spacer" />
        <span className="text-xs faint">
          window <span className="num">{rollout.windowMinutes}m</span> · by{" "}
          <span className="mono">{rollout.createdBy}</span>
        </span>
      </div>

      <Stepper rollout={rollout} />

      {rollout.state === "paused" && (
        <div className="error-box" role="status" data-testid="drift-banner" style={{ marginBottom: "var(--space-3)" }}>
          {driftDiffs && driftDiffs.length > 0 ? (
            <>
              <strong>Changed outside Reins — paused.</strong>
              <span style={{ display: "block", marginTop: "var(--space-1)" }}>
                {driftDiffs.join(" · ")}
              </span>
              <span className="text-xs muted" style={{ display: "block", marginTop: "var(--space-1)" }}>
                Nothing was reverted. Resume accepts the current Flagsmith state as the new baseline.
              </span>
            </>
          ) : (
            <strong>Paused — no weight changes until resumed.</strong>
          )}
        </div>
      )}
      {actions.length > 0 ? (
        <div className="btn-row">
          {actions.map((a) => (
            <button
              key={a}
              type="button"
              data-testid={`action-${a}`}
              className={a === "rollback" || a === "cancel" ? "btn danger" : a === "pause" ? "btn" : "btn primary"}
              disabled={busy || rollout.pendingAction !== null || readOnly}
              title={readOnly ? "read-only access" : undefined}
              onClick={() => ask(a)}
            >
              {actionLabel(a, rollout)}
            </button>
          ))}
        </div>
      ) : (
        <p className="muted text-sm" style={{ margin: 0 }}>
          {rollout.state === "done"
            ? "This rollout is closed. Start a new one to ship the next candidate."
            : "No actions available in this state."}
        </p>
      )}

      {rollout.state === "rolled_back" && (
        <p
          className="text-sm"
          style={{ margin: "var(--space-3) 0 0", color: "var(--approaching)" }}
          data-testid="incident-note"
        >
          Rolled back — resolve the incident to start a new rollout.
        </p>
      )}

      <ConfirmDialog
        open={pending !== null}
        copy={pending?.copy ?? null}
        actor={actor}
        busy={busy}
        onCancel={() => setPending(null)}
        onConfirm={() => {
          const p = pending;
          setPending(null);
          if (p) void onAction(p.action);
        }}
      />
    </div>
  );
}

/** New rollout / experiment form shown when no active rollout exists. */
export function NewRolloutForm({
  environment,
  variants,
  busy,
  onCreate,
  readOnly = false,
}: {
  feature: string;
  environment: string;
  variants: VariantWithStats[];
  busy: boolean;
  onCreate: (body: {
    mode: "rollout" | "experiment";
    candidateKey: string;
    steps: number[];
    split: number;
    windowMinutes: number;
  }) => Promise<void>;
  /** Viewer sessions (read-only demo access): creation is disabled. */
  readOnly?: boolean;
}) {
  const candidates = variants.filter((v) => v.key !== "control" && v.value.ok);
  const [mode, setMode] = useState<"rollout" | "experiment">("rollout");
  const [candidateKey, setCandidateKey] = useState(candidates[0]?.key ?? "");
  const [steps, setSteps] = useState("5, 25, 50, 100");
  const [split, setSplit] = useState(50);
  const [windowMinutes, setWindowMinutes] = useState(10);
  const [error, setError] = useState<string | null>(null);
  void environment;

  if (candidates.length === 0) {
    return (
      <div className="empty">
        No candidate variants on this feature. Add a multivariate option (with a key) in the
        Flagsmith dashboard, then return here to roll it out.
      </div>
    );
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = steps
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0 && n <= 100);
    if (mode === "rollout" && parsed.length === 0) {
      setError("Steps must be comma-separated integers between 1 and 100.");
      return;
    }
    setError(null);
    void onCreate({ mode, candidateKey, steps: parsed, split, windowMinutes });
  };

  return (
    <form className="panel" onSubmit={submit} data-testid="new-rollout-form">
      <h2 className="section-title">New {mode === "rollout" ? "rollout" : "experiment"}</h2>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
          gap: "var(--space-4)",
          marginBottom: "var(--space-4)",
        }}
      >
        <label className="field">
          Mode
          <select value={mode} onChange={(e) => setMode(e.target.value as "rollout" | "experiment")}>
            <option value="rollout">Guarded rollout</option>
            <option value="experiment">Flagsmith experiment</option>
          </select>
        </label>
        <label className="field">
          Candidate
          <select value={candidateKey} onChange={(e) => setCandidateKey(e.target.value)}>
            {candidates.map((v) => (
              <option key={v.key} value={v.key}>
                {v.key}
              </option>
            ))}
          </select>
        </label>
        {mode === "rollout" ? (
          <label className="field">
            Steps (% traffic)
            <input type="text" value={steps} onChange={(e) => setSteps(e.target.value)} />
          </label>
        ) : (
          <label className="field">
            Candidate split (%)
            <input
              type="number"
              min={1}
              max={99}
              value={split}
              onChange={(e) => setSplit(Number(e.target.value))}
            />
          </label>
        )}
        <label className="field">
          Guard window (min)
          <input
            type="number"
            min={1}
            max={1440}
            value={windowMinutes}
            onChange={(e) => setWindowMinutes(Number(e.target.value))}
          />
        </label>
      </div>
      <p className="text-xs muted" style={{ marginTop: 0 }}>
        Guardrail thresholds (SPEC §5.3): quality drop −{DEFAULT_THRESHOLDS.qualityDrop}, error rate
        +{DEFAULT_THRESHOLDS.errorRateIncrease * 100} pts, p95 ×{DEFAULT_THRESHOLDS.latencyMultiplier},
        cost ×{DEFAULT_THRESHOLDS.costMultiplier}, min {DEFAULT_THRESHOLDS.minRuns} runs per variant.
      </p>
      {error && (
        <p className="text-sm" role="alert" style={{ color: "var(--breached)" }}>
          {error}
        </p>
      )}
      <button
        type="submit"
        className="btn primary"
        disabled={busy || candidateKey === "" || readOnly}
        title={readOnly ? "read-only access" : undefined}
      >
        {busy ? "Creating…" : `Create ${mode === "rollout" ? "draft rollout" : "experiment"}`}
      </button>
    </form>
  );
}
