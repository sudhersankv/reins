/**
 * Per-variant running stats for the simulator's live summary (and chat footer helpers).
 */

export interface RunSample {
  score: number | null;
  latencyMs: number;
  costUsd?: number;
  error: boolean;
}

export interface VariantSummary {
  runs: number;
  meanScore: number | null;
  p95LatencyMs: number | null;
  meanCostUsd: number | null;
  errorRate: number;
}

export class VariantStats {
  private runs = 0;
  private errors = 0;
  private scoreSum = 0;
  private scoreCount = 0;
  private costSum = 0;
  private costCount = 0;
  private readonly latencies: number[] = [];

  add(sample: RunSample): void {
    this.runs += 1;
    if (sample.error) this.errors += 1;
    if (sample.score !== null) {
      this.scoreSum += sample.score;
      this.scoreCount += 1;
    }
    if (sample.costUsd !== undefined) {
      this.costSum += sample.costUsd;
      this.costCount += 1;
    }
    this.latencies.push(sample.latencyMs);
  }

  summary(): VariantSummary {
    return {
      runs: this.runs,
      meanScore: this.scoreCount > 0 ? this.scoreSum / this.scoreCount : null,
      p95LatencyMs: percentile(this.latencies, 95),
      meanCostUsd: this.costCount > 0 ? this.costSum / this.costCount : null,
      errorRate: this.runs > 0 ? this.errors / this.runs : 0,
    };
  }
}

export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[rank] ?? null;
}

export function fmtMoney(usd: number | null): string {
  if (usd === null) return "-";
  return `$${usd.toFixed(6)}`;
}
