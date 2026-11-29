import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ApiError,
  type ConfigDetailResponse,
  type RolloutAction,
} from "../api";
import { AuditTrail } from "../components/AuditTrail";
import { ExperimentPanel } from "../components/ExperimentPanel";
import { FlagsmithPanel } from "../components/FlagsmithPanel";
import { GuardInstrument } from "../components/GuardInstrument";
import { NewRolloutForm, RolloutControls } from "../components/RolloutControls";
import { TimeseriesChart } from "../components/TimeseriesChart";
import { VerdictPanel } from "../components/VerdictPanel";
import { DEFAULT_THRESHOLDS } from "../api";
import { MonoLabel, Panel, Pill } from "../design";
import { headline, readingFor } from "../lib/story";
import { FLAGSMITH_URL, useSession } from "../session";

const POLL_MS = 3000;

/** Window wide enough to include the whole current rollout (API max 1440). */
function windowFor(createdAt: string | undefined, serverNow: string | undefined): number {
  if (!createdAt) return 60;
  // Prefer the server's clock (evaluatedAt) so a skewed client clock can't shrink the window.
  const now = serverNow ? new Date(serverNow).getTime() : Date.now();
  const mins = Math.ceil((now - new Date(createdAt).getTime()) / 60_000) + 5;
  return Math.max(60, Math.min(1440, Number.isFinite(mins) ? mins : 60));
}

function modelName(data: ConfigDetailResponse, key: string | undefined): string {
  const v = data.variants.find((x) => x.key === key);
  return v && v.value.ok ? v.value.value.model.replace(/^.*\//, "") : (key ?? "—");
}

export function ConfigDetail({ env }: { env: string }) {
  const { feature = "" } = useParams();
  const { session } = useSession();
  const [data, setData] = useState<ConfigDetailResponse | null>(null);
  const [health, setHealth] = useState<"healthy" | "unhealthy" | null>(null);
  const [windowMin, setWindowMin] = useState(60);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!session || feature === "") return;
    try {
      const res = await session.api.getConfig(feature, env, windowMin);
      setData(res);
      setError(null);
      const want = windowFor(res.rollout?.createdAt, res.evaluation?.evaluatedAt);
      if (want > windowMin) setWindowMin(want);
    } catch (e) {
      setError(
        e instanceof ApiError
          ? { code: e.code, message: e.message }
          : { code: "network", message: e instanceof Error ? e.message : String(e) },
      );
    }
  }, [session, feature, env, windowMin]);

  // Feature Health lives on the list endpoint; refresh it with each action.
  const loadHealth = useCallback(async () => {
    if (!session) return;
    try {
      const res = await session.api.listConfigs(env);
      setHealth(res.configs.find((c) => c.name === feature)?.health ?? null);
    } catch {
      /* health is supplementary */
    }
  }, [session, env, feature]);

  useEffect(() => {
    void loadHealth();
  }, [loadHealth]);

  // Poll every 3 s, paused while the tab is hidden.
  useEffect(() => {
    void load();
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, POLL_MS);
    return () => clearInterval(id);
  }, [load]);

  useEffect(() => {
    setData(null);
    setWindowMin(60);
  }, [feature, env]);

  const runAction = useCallback(
    async (action: RolloutAction) => {
      if (!session || !data?.rollout) return;
      setBusy(true);
      setActionError(null);
      try {
        await session.api.rolloutAction(data.rollout.id, action);
        await load();
        void loadHealth();
      } catch (e) {
        setActionError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
    },
    [session, data?.rollout, load, loadHealth],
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
            ? "An unresolved incident blocks a new rollout. Resolve it first."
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

  const reading = useMemo(() => (data ? readingFor(data) : null), [data]);

  if (error) {
    return (
      <main className="console-page">
        <Link to="/console" className="back-link r-nav-link">
          ← AI configs
        </Link>
        <div className="error-box" role="alert">
          {error.message}
          <span className="code">{error.code}</span>
        </div>
      </main>
    );
  }

  if (!data || !reading) {
    return (
      <main className="console-page">
        <div className="loading r-caption">Loading {feature}…</div>
      </main>
    );
  }

  const rollout = data.rollout;
  // Drift banner: the latest drift_detected diff for the visible rollout, if any.
  const driftEntry = rollout
    ? [...data.audit]
        .filter((a) => a.action === "drift_detected" && a.rolloutId === rollout.id)
        .sort((a, b) => b.id - a.id)[0]
    : undefined;
  const driftDiffs = Array.isArray(driftEntry?.details["diffs"])
    ? (driftEntry!.details["diffs"] as string[])
    : undefined;
  const story = headline(data, reading, driftDiffs);
  const thresholds = rollout?.thresholds ?? DEFAULT_THRESHOLDS;
  const candidateKey = rollout?.candidateKey ?? data.variants.find((v) => v.key !== "control")?.key;

  return (
    <main className="console-page detail">
      <Link to="/console" className="back-link r-nav-link">
        ← AI configs
      </Link>

      <header className="story" data-tone={story.tone}>
        <div className="story-meta">
          <span className="mono story-flag">{data.feature.name}</span>
          <Pill tone={story.tone === "neutral" ? "neutral" : story.tone} data-testid="story-state">
            {story.state}
          </Pill>
          <span className="r-axis">{data.environment}</span>
        </div>
        <h1 className="story-title" data-testid="headline">
          {story.title}
        </h1>
        {story.support && <p className="story-support">{story.support}</p>}
      </header>

      {actionError && (
        <div className="error-box" role="alert">
          {actionError}
        </div>
      )}

      {data.warnings && data.warnings.length > 0 && (
        <div className="banner warn" role="note">
          {data.warnings.map((w, i) => (
            <span key={i} className="banner-line r-caption">
              {w}
            </span>
          ))}
        </div>
      )}

      <FlagsmithPanel
        feature={data.feature.name}
        enabled={data.feature.enabled}
        environment={data.environment}
        variants={data.variants}
        candidateKey={rollout?.candidateKey}
        health={health}
        flagsmithUrl={FLAGSMITH_URL}
      />

      <section className="reading-grid" aria-label="guard reading">
        <GuardInstrument
          reading={reading}
          thresholds={thresholds}
          windowMinutes={data.windowMinutes}
          candidateModel={modelName(data, candidateKey)}
          controlModel={modelName(data, "control")}
        />
        <VerdictPanel
          evaluation={reading.evaluation}
          atRollback={rollout?.state === "rolled_back"}
          thresholds={thresholds}
        >
          {rollout?.state === "rolled_back" ? (
            <>
              <MonoLabel>What Reins did</MonoLabel>
              <p>
                Set the candidate to 0% in Flagsmith and marked Feature Health unhealthy, without waiting for anyone. A
                human resolves the incident before the next try.
              </p>
            </>
          ) : rollout && ["canary", "ramp", "full", "paused"].includes(rollout.state) ? (
            <>
              <MonoLabel>What happens next</MonoLabel>
              <p>
                If a limit is crossed, Reins sets the candidate to 0% in Flagsmith on its own. Giving it more traffic
                needs a named human.
              </p>
            </>
          ) : null}
        </VerdictPanel>
      </section>

      {rollout && session ? (
        <RolloutControls
          rollout={rollout}
          environment={data.environment}
          actor={session.creds.actor}
          busy={busy}
          onAction={runAction}
          readOnly={session.role === "viewer"}
          driftDiffs={driftDiffs}
          audit={data.audit}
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

      {rollout?.mode === "experiment" && <ExperimentPanel rollout={rollout} />}

      <section className="history-grid">
        <Panel as="section" className="timeline-panel" aria-label="timeline">
          <header className="panel-head">
            <MonoLabel>Timeline</MonoLabel>
            <span className="spacer" />
            <span className="r-axis legend-human">human</span>
            <span className="r-axis legend-system">Reins guard</span>
          </header>
          <AuditTrail audit={data.audit} rolloutId={rollout?.id} />
        </Panel>
        <Panel as="section" className="chart-panel" aria-label="metrics over time">
          <header className="panel-head">
            <MonoLabel>Per-minute readings · last {data.windowMinutes} min</MonoLabel>
          </header>
          <TimeseriesChart series={data.timeseries} audit={data.audit} />
        </Panel>
      </section>
    </main>
  );
}
