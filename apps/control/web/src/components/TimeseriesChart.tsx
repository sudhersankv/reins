import { useMemo, useState } from "react";
import type { AuditEntry, TimeseriesBucket } from "../api";

type Metric = "quality" | "p95" | "cost";

const W = 720;
const H = 200;
const PAD = { top: 12, right: 12, bottom: 22, left: 46 };

const MARKER_ACTIONS = new Set([
  "create_rollout",
  "start",
  "approve",
  "finalize",
  "resolve",
  "breach",
  "manual_rollback",
  "rollback_applied",
  "set_weight_applied",
]);

const BREACH_ACTIONS = new Set(["breach", "manual_rollback", "rollback_applied"]);

function metricValue(b: TimeseriesBucket, m: Metric): number | null {
  if (m === "quality") return b.meanScore;
  if (m === "p95") return b.runs > 0 ? b.p95LatencyMs : null;
  return b.meanCostUsd;
}

function metricLabel(m: Metric): string {
  return m === "quality" ? "mean quality" : m === "p95" ? "p95 latency (ms)" : "mean cost (USD)";
}

/**
 * Hand-written SVG line chart (no chart dependency): per-minute metric per
 * variant, with audit events (start / approve / rollback) as marker ticks.
 * Numbers never animate layout; only the polyline points change.
 */
export function TimeseriesChart({
  series,
  audit,
}: {
  series: TimeseriesBucket[];
  audit: AuditEntry[];
}) {
  const [metric, setMetric] = useState<Metric>("quality");

  const { paths, yTicks, xTicks, markers, empty } = useMemo(() => {
    const byVariant = new Map<string, { t: number; v: number }[]>();
    let min = Infinity;
    let max = -Infinity;
    for (const b of series) {
      if (b.runs === 0) continue; // no traffic → no point (variant not live yet)
      const v = metricValue(b, metric);
      if (v === null) continue;
      const t = new Date(b.bucket).getTime();
      if (Number.isNaN(t)) continue;
      const arr = byVariant.get(b.variant) ?? [];
      arr.push({ t, v });
      byVariant.set(b.variant, arr);
      if (v < min) min = v;
      if (v > max) max = v;
    }
    if (byVariant.size === 0 || !Number.isFinite(min) || !Number.isFinite(max)) {
      return { paths: [], yTicks: [], xTicks: [], markers: [], empty: true };
    }
    let tMin = Infinity;
    let tMax = -Infinity;
    for (const arr of byVariant.values()) {
      for (const p of arr) {
        if (p.t < tMin) tMin = p.t;
        if (p.t > tMax) tMax = p.t;
      }
    }
    if (tMax <= tMin) tMax = tMin + 60_000;
    if (max <= min) {
      min = min === 0 ? 0 : min * 0.9;
      max = max === 0 ? 1 : max * 1.1;
    }
    const padY = (max - min) * 0.08;
    min -= padY;
    max += padY;

    const x = (t: number) => PAD.left + ((t - tMin) / (tMax - tMin)) * (W - PAD.left - PAD.right);
    const y = (v: number) => PAD.top + (1 - (v - min) / (max - min)) * (H - PAD.top - PAD.bottom);

    const paths = [...byVariant.entries()].map(([variant, pts]) => {
      const sorted = [...pts].sort((a, b) => a.t - b.t);
      return {
        variant,
        d: sorted.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(" "),
      };
    });

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => {
      const v = min + f * (max - min);
      return { y: y(v), label: metric === "quality" ? v.toFixed(2) : metric === "p95" ? String(Math.round(v)) : v.toPrecision(2) };
    });
    const xTicks = [0, 0.5, 1].map((f) => {
      const t = tMin + f * (tMax - tMin);
      return {
        x: x(t),
        label: new Date(t).toLocaleTimeString("en-GB", { hour12: false, hour: "2-digit", minute: "2-digit" }),
      };
    });

    const markers = audit
      .filter((a) => MARKER_ACTIONS.has(a.action))
      .map((a) => {
        const t = new Date(a.ts).getTime();
        if (Number.isNaN(t) || t < tMin || t > tMax) return null;
        const isBreach = BREACH_ACTIONS.has(a.action);
        return { x: x(t), action: a.action, isBreach, key: a.id };
      })
      .filter((m): m is NonNullable<typeof m> => m !== null);

    return { paths, yTicks, xTicks, markers, empty: false };
  }, [series, audit, metric]);

  return (
    <div className="chart-wrap">
      <div className="chart-legend">
        <span className="key">
          <span className="swatch control" /> control
        </span>
        <span className="key">
          <span className="swatch candidate" /> candidate
        </span>
        <div className="spacer" style={{ flex: 1 }} />
        <div className="metric-toggle" role="group" aria-label="chart metric">
          {(["quality", "p95", "cost"] as const).map((m) => (
            <button key={m} type="button" aria-pressed={metric === m} onClick={() => setMetric(m)}>
              {m === "p95" ? "p95" : m}
            </button>
          ))}
        </div>
      </div>
      {empty ? (
        <div className="empty">No runs in this window yet ({metricLabel(metric)}).</div>
      ) : (
        <svg
          viewBox={`0 0 ${W} ${H}`}
          width="100%"
          role="img"
          aria-label={`per-minute ${metricLabel(metric)} per variant`}
          style={{ display: "block" }}
        >
          {yTicks.map((t, i) => (
            <g key={i}>
              <line x1={PAD.left} x2={W - PAD.right} y1={t.y} y2={t.y} stroke="var(--border)" strokeWidth="1" />
              <text x={PAD.left - 6} y={t.y + 3} textAnchor="end" fontSize="9" fill="var(--faint)" fontFamily="var(--font-mono)">
                {t.label}
              </text>
            </g>
          ))}
          {xTicks.map((t, i) => (
            <text key={i} x={t.x} y={H - 6} textAnchor="middle" fontSize="9" fill="var(--faint)" fontFamily="var(--font-mono)">
              {t.label}
            </text>
          ))}
          {markers.map((m) => (
            <g key={m.key}>
              <line
                x1={m.x}
                x2={m.x}
                y1={PAD.top}
                y2={H - PAD.bottom}
                stroke={m.isBreach ? "var(--breached)" : "var(--candidate)"}
                strokeWidth={m.isBreach ? 2 : 1}
                strokeDasharray={m.isBreach ? "" : "3 3"}
              />
              <text
                x={m.x + 3}
                y={PAD.top + 8}
                fontSize="8"
                fill={m.isBreach ? "var(--breached)" : "var(--muted)"}
                fontFamily="var(--font-mono)"
              >
                {m.action}
              </text>
            </g>
          ))}
          {paths.map((p) => (
            <path
              key={p.variant}
              d={p.d}
              fill="none"
              stroke={p.variant === "control" ? "var(--control)" : "var(--candidate)"}
              strokeWidth={p.variant === "control" ? 1.5 : 2}
              strokeLinejoin="round"
            />
          ))}
        </svg>
      )}
    </div>
  );
}
