import { useMemo, useState } from "react";
import type { AuditEntry, TimeseriesBucket } from "../api";

type Metric = "quality" | "p95" | "cost";

const W = 720;
const H = 220;
const PAD = { top: 12, right: 30, bottom: 26, left: 52 };

const MARKER_ACTIONS = new Set([
  "create_rollout",
  "start",
  "approve",
  "pause",
  "resume",
  "cancel",
  "finalize",
  "resolve",
  "breach",
  "manual_rollback",
  "rollback_applied",
  "set_weight_applied",
  "finalize_applied",
  "resolve_applied",
]);

const BREACH_ACTIONS = new Set(["breach", "manual_rollback", "rollback_applied"]);

/** Short, human-friendly marker labels — same vocabulary as the audit trail. */
const MARKER_LABEL: Record<string, string> = {
  create_rollout: "created",
  start: "start",
  approve: "approved",
  pause: "paused",
  resume: "resumed",
  cancel: "cancelled",
  finalize: "finalized",
  resolve: "resolved",
  breach: "breach",
  manual_rollback: "rolled back",
  rollback_applied: "rolled back",
  set_weight_applied: "weight set",
  finalize_applied: "promoted",
  resolve_applied: "marked healthy",
};

export interface ChartMarker {
  x: number;
  action: string;
  isBreach: boolean;
  key: number;
}

export interface MergedMarker {
  x: number;
  label: string;
  isBreach: boolean;
  key: number;
}

/** Merge distance: ~2% of the chart's inner width. */
export function mergeDistancePx(innerWidth: number): number {
  return innerWidth * 0.02;
}

/**
 * Merge markers that are closer than ~2% of the inner width into one marker
 * whose label lists the events in order ("start · weight set"). Breach styling
 * wins within a group; duplicate labels collapse ("rolled back", not
 * "rolled back · rolled back").
 */
export function mergeMarkers(markers: ChartMarker[], innerWidth: number): MergedMarker[] {
  const sorted = [...markers].sort((a, b) => a.x - b.x);
  const threshold = mergeDistancePx(innerWidth);
  const groups: ChartMarker[][] = [];
  for (const m of sorted) {
    const group = groups[groups.length - 1];
    if (group && m.x - group[group.length - 1]!.x <= threshold) {
      group.push(m);
    } else {
      groups.push([m]);
    }
  }
  return groups.map((group) => {
    const labels: string[] = [];
    for (const m of group) {
      const label = MARKER_LABEL[m.action] ?? m.action;
      if (labels[labels.length - 1] !== label && !labels.includes(label)) labels.push(label);
    }
    return {
      x: group[0]!.x,
      label: labels.join(" · "),
      isBreach: group.some((m) => m.isBreach),
      key: group[0]!.key,
    };
  });
}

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

    const rawMarkers = audit
      .filter((a) => MARKER_ACTIONS.has(a.action))
      .map((a) => {
        const t = new Date(a.ts).getTime();
        if (Number.isNaN(t) || t < tMin || t > tMax) return null;
        const isBreach = BREACH_ACTIONS.has(a.action);
        return { x: x(t), action: a.action, isBreach, key: a.id };
      })
      .filter((m): m is NonNullable<typeof m> => m !== null);
    const markers = mergeMarkers(rawMarkers, W - PAD.left - PAD.right);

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
              <line x1={PAD.left} x2={W - PAD.right} y1={t.y} y2={t.y} stroke="rgba(255,255,255,0.06)" strokeWidth="1" />
              <text x={PAD.left - 6} y={t.y + 3} textAnchor="end" fontSize="11" fill="var(--r-muted)" fontFamily="var(--r-font-mono)">
                {t.label}
              </text>
            </g>
          ))}
          {xTicks.map((t, i) => (
            <text key={i} x={t.x} y={H - 6} textAnchor="middle" fontSize="11" fill="var(--r-muted)" fontFamily="var(--r-font-mono)">
              {t.label}
            </text>
          ))}
          {markers.map((m, i) => (
            <g key={m.key}>
              <line
                x1={m.x}
                x2={m.x}
                y1={PAD.top}
                y2={H - PAD.bottom}
                stroke={m.isBreach ? "var(--r-coral)" : "rgba(251,250,249,0.25)"}
                strokeWidth={m.isBreach ? 2 : 1}
                strokeDasharray={m.isBreach ? "" : "3 3"}
              />
              <text
                x={m.x + 3}
                y={PAD.top + 8 + (i % 2) * 9}
                fontSize="10"
                fill={m.isBreach ? "var(--r-coral)" : "var(--r-muted)"}
                fontFamily="var(--r-font-mono)"
              >
                {m.label}
              </text>
            </g>
          ))}
          {paths.map((p) => (
            <path
              key={p.variant}
              d={p.d}
              fill="none"
              stroke={p.variant === "control" ? "var(--r-secondary)" : "var(--r-coral)"}
              strokeWidth={p.variant === "control" ? 1.5 : 2}
              strokeLinejoin="round"
            />
          ))}
        </svg>
      )}
    </div>
  );
}
