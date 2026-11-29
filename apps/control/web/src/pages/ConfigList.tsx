import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ApiError, type ConfigSummary, type Reason } from "../api";
import { SplitBar } from "../components/SplitBar";
import { MonoLabel, Panel, Pill } from "../design";
import { fmtAgo, groupConfigs, isMigrated, listSentence, readingFor } from "../lib/story";
import { useSession } from "../session";

const ACTIVE_REFRESH_MS = 30_000;

interface RowExtra {
  reason: Reason | null;
  quality: { candidate: number; control: number } | null;
}

function modelOf(c: ConfigSummary, key: string | undefined): string | null {
  const v = c.variants.find((x) => x.key === key);
  return v && v.value.ok ? v.value.value.model.replace(/^.*\//, "") : null;
}

function Row({ config, extra }: { config: ConfigSummary; extra: RowExtra | undefined }) {
  const control = config.variants.find((v) => v.key === "control");
  const candKey = config.rollout?.candidateKey ?? config.variants.find((v) => v.key !== "control")?.key;
  const candidate = config.variants.find((v) => v.key === candKey);
  const candWeight = config.variants.filter((v) => v.key !== "control").reduce((s, v) => s + v.weight, 0);
  const s = listSentence(config, extra?.reason, extra?.quality);
  const ctrlModel = modelOf(config, "control");
  const candModel = candidate ? modelOf(config, candidate.key) : null;
  const last = config.rollout?.updatedAt;
  return (
    <li>
      <Link
        to={`/console/${encodeURIComponent(config.name)}`}
        className="config-row r-focus"
        data-testid={`config-${config.name}`}
      >
        <span className="cr-name">
          <span className="mono">{config.name}</span>
          {isMigrated(config.name) && <span className="cr-models r-axis">Migrated by the Agent Skill</span>}
          <span className="cr-models r-axis" title={ctrlModel ?? undefined}>
            {ctrlModel ?? "—"}
          </span>
          {candModel && (
            <span className="cr-models r-axis" title={candModel}>
              → {candModel}
            </span>
          )}
        </span>
        <span className={`cr-story tone-${s.tone}`}>
          {s.text}
          {!config.enabled && <span className="r-axis"> · flag disabled</span>}
        </span>
        <span className="cr-split">
          <SplitBar controlWeight={control?.weight ?? 100} candidateWeight={candWeight} />
          <span className="r-axis r-num">
            {100 - candWeight} / {candWeight}
          </span>
        </span>
        <span className="cr-health">
          <Pill tone={config.health === "healthy" ? "good" : "coral"} data-testid={`health-${config.health}`}>
            {config.health}
          </Pill>
        </span>
        <span className="cr-when r-axis">{last ? fmtAgo(last) : "—"}</span>
      </Link>
    </li>
  );
}

function Group({ title, note, configs, extras }: { title: string; note: string; configs: ConfigSummary[]; extras: Record<string, RowExtra> }) {
  if (configs.length === 0) return null;
  return (
    <section className="config-group">
      {title !== "" && (
        <div className="group-head">
          <h2 className="r-tile-title">{title}</h2>
          <span className="r-caption">{note}</span>
        </div>
      )}
      <Panel flush className="config-table">
        <div className="config-cols" aria-hidden>
          <MonoLabel size="micro">Flag · models</MonoLabel>
          <MonoLabel size="micro">What Reins is doing</MonoLabel>
          <MonoLabel size="micro">Flagsmith split</MonoLabel>
          <MonoLabel size="micro">Feature Health</MonoLabel>
          <MonoLabel size="micro">Last change</MonoLabel>
        </div>
        <ul className="config-rows">
          {configs.map((c) => (
            <Row key={c.id} config={c} extra={extras[c.name]} />
          ))}
        </ul>
      </Panel>
    </section>
  );
}

export function ConfigList({ env }: { env: string }) {
  const { session } = useSession();
  const [configs, setConfigs] = useState<ConfigSummary[] | null>(null);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [extras, setExtras] = useState<Record<string, RowExtra>>({});
  const fetched = useRef(new Map<string, number>());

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

  // Rows with a rollout: fetch the detail to quote numbers. Rolled back → once per
  // rollout (the breach snapshot never changes); running → at most every 30 s.
  // Failures are forgotten so the next poll retries (e.g. right after a token swap).
  useEffect(() => {
    if (!session || !configs) return;
    const now = Date.now();
    for (const c of configs) {
      const r = c.rollout;
      if (!r || r.state === "draft" || r.state === "done") continue;
      const settled = r.state === "rolled_back";
      const key = `${session.creds.token.slice(-6)}:${env}:${r.id}:${r.state}`;
      const last = fetched.current.get(key);
      if (last !== undefined && (settled || now - last < ACTIVE_REFRESH_MS)) continue;
      fetched.current.set(key, now);
      session.api
        .getConfig(c.name, env, 60)
        .then((d) => {
          const reading = readingFor(d);
          const reason = reading.evaluation?.reasons.find((x) => x.rule !== "min_runs") ?? null;
          const quality =
            reading.control?.meanScore != null && reading.candidate?.meanScore != null
              ? { candidate: reading.candidate.meanScore, control: reading.control.meanScore }
              : null;
          setExtras((prev) => ({ ...prev, [c.name]: { reason, quality } }));
        })
        .catch(() => {
          fetched.current.delete(key);
        });
    }
  }, [session, configs, env]);

  const groups = configs ? groupConfigs(configs) : null;

  return (
    <main className="console-page">
      <header className="list-head">
        <MonoLabel>Console · {env}</MonoLabel>
        <h1 className="r-section" style={{ margin: "12px 0 0" }}>
          AI configs under Reins
        </h1>
        <p className="r-reading list-sub">
          Each row is a Flagsmith flag that holds a prompt, a model and its params. Flagsmith splits the traffic; Reins
          scores every answer and moves the split only when a human approves.
        </p>
      </header>
      {error ? (
        <div className="error-box" role="alert">
          {error.message}
          <span className="code">{error.code}</span>
        </div>
      ) : configs === null || groups === null ? (
        <div className="loading r-caption">Loading configs…</div>
      ) : configs.length === 0 ? (
        <Panel className="empty">
          No <span className="mono">ai_*</span> flags in {env}. Create one with the Reins agent skill or in Flagsmith.
        </Panel>
      ) : (
        <>
          <Group title="Demo" note="The live story: a cheaper model that got rolled back." configs={groups.demo} extras={extras} />
          <Group title="Everything else" note="Experiment configs and agents migrated by the Agent Skill." configs={groups.other} extras={extras} />
          {groups.test.length > 0 && (
            <details className="test-group">
              <summary className="r-tile-title">
                Test flags (from development) <span className="r-caption">{groups.test.length} flags</span>
              </summary>
              <Group title="" note="" configs={groups.test} extras={extras} />
            </details>
          )}
        </>
      )}
      <p className="r-axis" style={{ marginTop: 24 }}>
        Refreshes every 3 s.
      </p>
    </main>
  );
}
