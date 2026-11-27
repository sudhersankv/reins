/** Number/time formatting for the console. All output assumes tabular mono rendering. */

export function fmtScore(n: number | null): string {
  return n === null ? "—" : n.toFixed(2);
}

export function fmtMs(n: number): string {
  if (n <= 0) return "—";
  return n >= 1000 ? `${(n / 1000).toFixed(2)} s` : `${Math.round(n)} ms`;
}

export function fmtCost(n: number | null): string {
  if (n === null || n <= 0) return "—";
  if (n < 0.001) return `$${n.toFixed(5)}`;
  return `$${n.toFixed(4)}`;
}

export function fmtRate(n: number): string {
  return `${(n * 100).toFixed(1)}%`;
}

export function fmtInt(n: number): string {
  return n.toLocaleString("en-US");
}

export function fmtPct(n: number): string {
  return `${n}%`;
}

/** "12:04:31" clock time for dense audit lists; ISO-safe. */
export function fmtTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString("en-GB", { hour12: false });
}

export function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" })} ${fmtTime(iso)}`;
}

export function fmtParams(params: Record<string, unknown> | undefined): string {
  if (!params || Object.keys(params).length === 0) return "—";
  return Object.entries(params)
    .map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`)
    .join("  ");
}
