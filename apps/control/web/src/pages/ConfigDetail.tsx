import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ApiError,
  type ConfigDetailResponse,
  type RolloutAction,
} from "../api";
import { AuditTrail } from "../components/AuditTrail";
import { ExperimentPanel } from "../components/ExperimentPanel";
import { NewRolloutForm, RolloutControls } from "../components/RolloutControls";
import { SplitBar } from "../components/SplitBar";
import { TimeseriesChart } from "../components/TimeseriesChart";
import { VariantCompare } from "../components/VariantCompare";
import { VerdictPanel } from "../components/VerdictPanel";
import { FLAGSMITH_URL, useSession } from "../session";

const POLL_MS = 3000;

export function ConfigDetail({ env }: { env: string }) {
  const { feature = "" } = useParams();
  const { session } = useSession();
  const [data, setData] = useState<ConfigDetailResponse | null>(null);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!session || feature === "") return;
    try {
      const res = await session.api.getConfig(feature, env, 60);
      setData(res);
      setError(null);
    } catch (e) {
      setError(
        e instanceof ApiError
          ? { code: e.code, message: e.message }
          : { code: "network", message: e instanceof Error ? e.message : String(e) },
      );
    }
  }, [session, feature, env]);

  // Poll every 3 s, paused while the tab is hidden.
  useEffect(() => {
    setData(null);
    void load();
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, POLL_MS);
    return () => clearInterval(id);
  }, [load]);

  const runAction = useCallback(
    async (action: RolloutAction) => {
      if (!session || !data?.rollout) return;
      setBusy(true);
      setActionError(null);
      try {
        await session.api.rolloutAction(data.rollout.id, action);
        await load();
      } catch (e) {
        setActionError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
    },
    [session, data?.rollout, load],
  );

  const create = useCallback(
    async (body: {
      mode: "rollout" | "experiment";
      candidateKey: string;
      steps: number[];
      split: number;
      windowMinutes: number;
    }) => {
      if (!session) return;
      setBusy(true);
      setActionError(null);
      try {
        if (body.mode === "rollout") {
          await session.api.createRollout(feature, {
            env,
            candidateKey: body.candidateKey,
            steps: body.steps,
            windowMinutes: body.windowMinutes,
          });
        } else {
          await session.api.createExperiment(feature, {
            env,
            candidateKey: body.candidateKey,
            split: body.split,
            windowMinutes: body.windowMinutes,
          });
        }
        await load();
      } catch (e) {
        setActionError(
          e instanceof ApiError && e.code === "resolve_required"
            ? "An unresolved incident blocks a new rollout — resolve it first."
            : e instanceof ApiError
              ? e.message
              : e instanceof Error
                ? e.message
                : String(e),
        );
      } finally {
        setBusy(false);
      }
    },
    [session, feature, env, load],
  );

  if (error) {
    return (
      <main className="page">
        <p className="page-sub">
          <Link to="/">← all configs</Link>
        </p>
        <div className="error-box" role="alert">
          {error.message}
          <span className="code">{error.code}</span>
        </div>
      </main>
    );
  }

  if (!data) {
    return (
      <main className="page">
        <div className="loading">Loading {feature}…</div>
      </main>
    );
  }

  const control = data.variants.find((v) => v.key === "control");
  const candidate = data.variants.find((v) => v.key === data.rollout?.candidateKey) ??
    data.variants.find((v) => v.key !== "control");
  const candidateWeight = candidate?.weight ?? 0;
  // Drift banner: the latest drift_detected diff for the visible rollout, if any.
  const driftEntry = data.rollout
    ? [...data.audit]
        .filter((a) => a.action === "drift_detected" && a.rolloutId === data.rollout!.id)
        .sort((a, b) => b.id - a.id)[0]
    : undefined;
  const driftDiffs = Array.isArray(driftEntry?.details["diffs"])
    ? (driftEntry!.details["diffs"] as string[])
    : undefined;

  return (
    <main className="page detail">
      <div className="header-row" style={{ marginBottom: "var(--space-3)" }}>
        <Link to="/" className="text-sm faint">
          ← configs
        </Link>
        <h1 className="page-title mono" style={{ margin: 0 }}>
          {data.feature.name}
        </h1>
        {!data.feature.enabled && <span className="pill neutral">disabled — SDK uses code defaults</span>}
        <div className="spacer" />
        <a href={FLAGSMITH_URL} target="_blank" rel="noreferrer" className="text-sm">
          Open in Flagsmith ↗
        </a>
      </div>

      <div className="panel slim" style={{ marginBottom: "var(--space-3)" }}>
        <SplitBar
          controlWeight={control?.weight ?? 100}
          candidateWeight={candidateWeight}
          showLegend
        />
      </div>

      {actionError && (
        <div className="error-box" role="alert" style={{ marginBottom: "var(--space-4)" }}>
          {actionError}
        </div>
      )}

      {data.warnings && data.warnings.length > 0 && (
        <div className="panel slim" role="note" style={{ marginBottom: "var(--space-3)" }}>
          {data.warnings.map((w, i) => (
            <p key={i} className="text-xs" style={{ margin: 0, color: "var(--approaching)" }}>
              {w}
            </p>
          ))}
        </div>
      )}

      <div className="panel-grid two">
        <div>
          <h2 className="section-title">Variants · last {data.windowMinutes} min</h2>
          <VariantCompare variants={data.variants} rollout={data.rollout} />
          <div style={{ marginTop: "var(--space-4)" }}>
            <h2 className="section-title">Traffic</h2>
            <div className="panel">
              <TimeseriesChart series={data.timeseries} audit={data.audit} />
            </div>
          </div>
        </div>

        <div>
          <h2 className="section-title">Guard verdict</h2>
          <VerdictPanel
            evaluation={data.evaluation}
            atRollback={data.rollout?.state === "rolled_back"}
          />
          <div style={{ marginTop: "var(--space-4)" }}>
            {data.rollout && session ? (
              <RolloutControls
                rollout={data.rollout}
                environment={data.environment}
                actor={session.creds.actor}
                busy={busy}
                onAction={runAction}
                readOnly={session.role === "viewer"}
                driftDiffs={driftDiffs}
              />
            ) : (
              <NewRolloutForm
                feature={data.feature.name}
                environment={data.environment}
                variants={data.variants}
                busy={busy}
                onCreate={create}
                readOnly={session?.role === "viewer"}
              />
            )}
          </div>
          {data.rollout?.mode === "experiment" && (
            <div style={{ marginTop: "var(--space-4)" }}>
              <ExperimentPanel rollout={data.rollout} />
            </div>
          )}
          <div style={{ marginTop: "var(--space-4)" }}>
            <h2 className="section-title">Audit trail</h2>
            <div className="panel">
              <AuditTrail audit={data.audit} />
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
