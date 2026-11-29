import { useState, type FormEvent } from "react";
import {
  DEFAULT_THRESHOLDS,
  type AuditEntry,
  type Rollout,
  type RolloutAction,
  type VariantWithStats,
} from "../api";
import { MonoLabel, Panel, Pill } from "../design";
import { actionLabel, confirmCopy, legalActions, needsConfirm, type ConfirmCopy } from "../lib/actions";
import { fmtTime } from "../lib/format";
import { ConfirmDialog } from "./ConfirmDialog";

const STATE_WORD: Record<Rollout["state"], string> = {
  draft: "draft",
  canary: "canary",
  ramp: "ramping",
  full: "full",
  done: "done",
  paused: "paused",
  rolled_back: "rolled back",
};

interface StepSign {
  actor: string;
  ts: string;
}

/** Who opened each step: start → step 0, the n-th approve → step n. */
export function stepApprovals(rollout: Rollout, audit: AuditEntry[]): (StepSign | null)[] {
  const mine = audit
    .filter((a) => a.rolloutId === rollout.id && a.actor !== "system")
    .sort((a, b) => new Date(a.ts).getTime() - new Date(b.ts).getTime() || a.id - b.id);
  const out: (StepSign | null)[] = rollout.steps.map(() => null);
  const start = mine.find((a) => a.action === "start");
  if (start) out[0] = { actor: start.actor, ts: start.ts };
  mine
    .filter((a) => a.action === "approve")
    .forEach((a, i) => {
      if (i + 1 < out.length) out[i + 1] = { actor: a.actor, ts: a.ts };
    });
  return out;
}

function Ladder({ rollout, audit }: { rollout: Rollout; audit: AuditEntry[] }) {
  if (rollout.mode === "experiment") {
    return (
      <p className="r-body-sm" style={{ margin: "12px 0 20px", color: "var(--r-secondary)" }}>
        Flagsmith experiment #{rollout.experimentId} at a fixed{" "}
        <span className="r-num">{rollout.steps[0]}%</span> candidate split.
      </p>
    );
  }
  const signs = stepApprovals(rollout, audit);
  const stopped = rollout.state === "rolled_back";
  const stopEntry = stopped
    ? [...audit]
        .filter((a) => a.rolloutId === rollout.id && (a.action === "breach" || a.action === "manual_rollback"))
        .sort((a, b) => b.id - a.id)[0]
    : undefined;
  return (
    <ol className="stepper" aria-label="rollout steps">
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
        const sign = signs[i];
        const waiting = !stopped && rollout.state !== "done" && rollout.state !== "draft" && i === rollout.stepIndex + 1;
        return (
          <li className={`step ${cls}`} key={`${i}-${pct}`}>
            <div className="step-rail">
              <span className="dot" />
              {i < rollout.steps.length - 1 && <span className="bar" />}
            </div>
            <span className="pct r-num">{pct}%</span>
            <span className="step-sign r-caption">
              {sign ? (
                <>
                  {i === 0 ? "started" : "approved"} by <strong className="mono">{sign.actor}</strong>{" "}
                  <span className="r-num">{fmtTime(sign.ts)}</span>
                </>
              ) : waiting ? (
                "needs a human approval"
              ) : rollout.state === "draft" && i === 0 ? (
                "needs a human to start"
              ) : (
                "not reached"
              )}
            </span>
            {cls === "stopped" && (
              <span className="step-stop r-caption">
                {stopEntry?.action === "breach" ? "guard rolled back here" : "rolled back here"}
                {stopEntry ? <> · <span className="r-num">{fmtTime(stopEntry.ts)}</span></> : null}
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function buttonClass(a: RolloutAction): string {
  if (a === "rollback" || a === "cancel") return "r-btn r-btn--graphite r-btn--plain r-btn--sm act danger";
  if (a === "pause") return "r-btn r-btn--ghost r-btn--sm act";
  return "r-btn r-btn--coral act primary";
}

/**
 * Rollout ladder + exactly the actions legal in the current state (D4,
 * mirrored from the server machine). Exposure-increasing actions confirm with
 * exact before→after numbers; rollback confirms too. Pause acts immediately.
 */
export function RolloutControls({
  rollout,
  environment,
  actor,
  busy,
  onAction,
  readOnly = false,
  driftDiffs,
  audit = [],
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
  /** Audit entries, to show who approved each step. */
  audit?: AuditEntry[];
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
    <Panel as="section" className="rollout-panel" data-testid="rollout-controls" aria-label="rollout">
      <header className="panel-head">
        <MonoLabel>{rollout.mode === "experiment" ? "Experiment" : "Rollout ladder"}</MonoLabel>
        <Pill
          tone={rollout.state === "rolled_back" ? "coral" : rollout.state === "paused" ? "warn" : rollout.state === "draft" || rollout.state === "done" ? "neutral" : "good"}
          data-testid="rollout-state"
        >
          {STATE_WORD[rollout.state]}
        </Pill>
        {rollout.pendingAction && <Pill tone="warn">applying {rollout.pendingAction}…</Pill>}
        {rollout.lastError && <span className="r-caption" style={{ color: "var(--r-coral)" }}>{rollout.lastError}</span>}
        <span className="spacer" />
        <span className="r-axis">
          guard window {rollout.windowMinutes} min · created by {rollout.createdBy}
        </span>
      </header>

      <Ladder rollout={rollout} audit={audit} />

      {rollout.state === "paused" && (
        <div className="banner warn" role="status" data-testid="drift-banner">
          {driftDiffs && driftDiffs.length > 0 ? (
            <>
              <strong>Changed outside Reins — paused.</strong>
              <span className="banner-line mono">{driftDiffs.join(" · ")}</span>
              <span className="banner-line r-caption">
                Nothing was reverted. Resume accepts the current Flagsmith state as the new baseline.
              </span>
            </>
          ) : (
            <strong>Paused — no weight changes until resumed.</strong>
          )}
        </div>
      )}

      <div className="actions-row">
        {actions.length > 0 ? (
          <div className="btn-row">
            {actions.map((a) => (
              <button
                key={a}
                type="button"
                data-testid={`action-${a}`}
                className={buttonClass(a)}
                disabled={busy || rollout.pendingAction !== null || readOnly}
                title={readOnly ? "read-only access" : undefined}
                onClick={() => ask(a)}
              >
                {actionLabel(a, rollout)}
              </button>
            ))}
          </div>
        ) : (
          <p className="r-caption" style={{ margin: 0 }}>
            {rollout.state === "done"
              ? "This rollout is closed. Start a new one to ship the next candidate."
              : "No actions in this state."}
          </p>
        )}
        <p className="r-caption actions-note">
          {readOnly
            ? "Read-only demo access: actions are visible but disabled."
            : `Every exposure increase is confirmed and recorded as ${actor}.`}
        </p>
      </div>

      {rollout.state === "rolled_back" && (
        <p className="r-caption incident" data-testid="incident-note">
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
    </Panel>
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
      <Panel className="empty">
        No candidate variants on this flag. Add a multivariate option with a key in Flagsmith to roll it out.
      </Panel>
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
    <Panel as="section" className="new-rollout">
      <form onSubmit={submit} data-testid="new-rollout-form">
        <header className="panel-head">
          <MonoLabel>New {mode === "rollout" ? "guarded rollout" : "Flagsmith experiment"}</MonoLabel>
        </header>
        <div className="form-grid">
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
              <input type="number" min={1} max={99} value={split} onChange={(e) => setSplit(Number(e.target.value))} />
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
        <p className="r-caption">
          Limits: quality −{DEFAULT_THRESHOLDS.qualityDrop}, error rate +{DEFAULT_THRESHOLDS.errorRateIncrease * 100} pts, p95 ×
          {DEFAULT_THRESHOLDS.latencyMultiplier}, cost ×{DEFAULT_THRESHOLDS.costMultiplier}, at least {DEFAULT_THRESHOLDS.minRuns} runs per
          variant.
        </p>
        {error && (
          <p className="r-caption" role="alert" style={{ color: "var(--r-coral)" }}>
            {error}
          </p>
        )}
        <button
          type="submit"
          className="r-btn r-btn--coral"
          disabled={busy || candidateKey === "" || readOnly}
          title={readOnly ? "read-only access" : undefined}
        >
          {busy ? "Creating…" : `Create ${mode === "rollout" ? "draft rollout" : "experiment"}`}
        </button>
      </form>
    </Panel>
  );
}
