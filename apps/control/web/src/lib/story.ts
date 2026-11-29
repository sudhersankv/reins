/**
 * Plain-language story of a config: which numbers the console shows (live
 * window or the snapshot the guard recorded at rollback) and the sentence that
 * explains them. Pure functions, no React.
 */

import type {
  AuditEntry,
  ConfigDetailResponse,
  ConfigSummary,
  Evaluation,
  Reason,
  Rollout,
  VariantStats,
  VariantView,
} from "../api";
import { fmtCost, fmtMs, fmtRate, fmtScore } from "./format";
import { costDelta, errorRateDelta, latencyDelta, overallStatus, qualityDelta } from "./guardrail";

export interface Reading {
  control: VariantStats | null;
  candidate: VariantStats | null;
  evaluation: Evaluation | null;
  /** "breach" = the snapshot the guard stored with the breach event. */
  source: "live" | "breach";
  /** When the snapshot was taken (breach source only). */
  at?: string;
}

function isStats(v: unknown): v is VariantStats {
  if (typeof v !== "object" || v === null) return false;
  const s = v as Record<string, unknown>;
  return typeof s["runs"] === "number" && typeof s["errorRate"] === "number";
}

function isEvaluation(v: unknown): v is Evaluation {
  if (typeof v !== "object" || v === null) return false;
  const e = v as Record<string, unknown>;
  return typeof e["verdict"] === "string" && Array.isArray(e["reasons"]);
}

/** Latest breach entry for this rollout (newest by ts, then id). */
export function breachEntry(audit: AuditEntry[], rolloutId: string | undefined): AuditEntry | undefined {
  if (!rolloutId) return undefined;
  return audit
    .filter((a) => a.action === "breach" && a.rolloutId === rolloutId)
    .sort((a, b) => new Date(b.ts).getTime() - new Date(a.ts).getTime() || b.id - a.id)[0];
}

/**
 * Rolled back by the guard → show what the guard saw at the breach (the live
 * window empties once the candidate stops serving). Otherwise the live window.
 */
export function readingFor(data: ConfigDetailResponse): Reading {
  const rollout = data.rollout;
  const control = data.variants.find((v) => v.key === "control")?.stats ?? null;
  const candKey = rollout?.candidateKey;
  const candidate =
    (candKey ? data.variants.find((v) => v.key === candKey)?.stats : undefined) ??
    data.variants.find((v) => v.key !== "control")?.stats ??
    null;
  if (rollout?.state === "rolled_back") {
    const b = breachEntry(data.audit, rollout.id);
    if (b && isStats(b.details["control"]) && isStats(b.details["candidate"])) {
      return {
        control: b.details["control"],
        candidate: b.details["candidate"],
        evaluation: isEvaluation(b.details["evaluation"]) ? b.details["evaluation"] : data.evaluation,
        source: "breach",
        at: b.ts,
      };
    }
  }
  return { control, candidate, evaluation: data.evaluation, source: "live" };
}

/** "10×", "1.5×" — one decimal under 10, whole numbers above. */
export function fmtTimes(ratio: number): string {
  if (!Number.isFinite(ratio) || ratio <= 0) return "—";
  return ratio >= 9.5 ? `${Math.round(ratio)}×` : `${ratio.toFixed(1).replace(/\.0$/, "")}×`;
}

const RULE_NOUN: Record<Reason["rule"], string> = {
  quality: "answer quality",
  error_rate: "the error rate",
  latency: "p95 latency",
  cost: "cost per answer",
  min_runs: "sample size",
};

function reasonPhrase(r: Reason): string {
  switch (r.rule) {
    case "quality":
      return `answer quality fell to ${fmtScore(r.candidateValue)} (control ${fmtScore(r.controlValue)})`;
    case "error_rate":
      return `the error rate rose to ${fmtRate(r.candidateValue)} (control ${fmtRate(r.controlValue)})`;
    case "latency":
      return `p95 latency rose to ${fmtMs(r.candidateValue)} (control ${fmtMs(r.controlValue)})`;
    case "cost":
      return `cost per answer rose to ${fmtCost(r.candidateValue)} (control ${fmtCost(r.controlValue)})`;
    case "min_runs":
      return r.message;
  }
}

/** "It was 10× cheaper and 1.7× faster with no errors — not worth it." */
export function tradeoffSentence(control: VariantStats | null, candidate: VariantStats | null): string | null {
  if (!control || !candidate) return null;
  const gains: string[] = [];
  if (control.meanCostUsd && candidate.meanCostUsd && candidate.meanCostUsd < control.meanCostUsd * 0.8) {
    gains.push(`${fmtTimes(control.meanCostUsd / candidate.meanCostUsd)} cheaper`);
  }
  if (control.p95LatencyMs > 0 && candidate.p95LatencyMs > 0 && candidate.p95LatencyMs < control.p95LatencyMs * 0.85) {
    gains.push(`${fmtTimes(control.p95LatencyMs / candidate.p95LatencyMs)} faster`);
  }
  if (gains.length === 0) return null;
  const errs = candidate.errorRate === 0 ? " with no errors" : "";
  return `It was ${gains.join(" and ")}${errs}, but cheaper wrong answers are not worth shipping.`;
}

function weightAt(rollout: Rollout): number {
  return rollout.steps[rollout.stepIndex] ?? rollout.currentWeight;
}

function modelOf(v: VariantView | undefined): string {
  if (!v || !v.value.ok) return v?.key ?? "the candidate";
  return v.value.value.model.replace(/^.*\//, "");
}

export interface Headline {
  /** The one sentence a judge reads first. */
  title: string;
  /** Supporting sentence: trade-off, next step, or who acts next. */
  support: string | null;
  tone: "coral" | "good" | "warn" | "neutral";
  /** Short state word for the status pill. */
  state: string;
}

export function headline(data: ConfigDetailResponse, reading: Reading, driftDiffs?: string[]): Headline {
  const r = data.rollout;
  const candidate = data.variants.find((v) => v.key === (r?.candidateKey ?? "")) ?? data.variants.find((v) => v.key !== "control");
  const cand = modelOf(candidate);
  const ctrl = modelOf(data.variants.find((v) => v.key === "control"));
  const evaluation = reading.evaluation;
  const breach = evaluation?.reasons.find((x) => x.rule !== "min_runs");

  if (!r) {
    const others = data.variants.filter((v) => v.key !== "control").length;
    return {
      title: `Control (${ctrl}) serves 100% of traffic. No rollout is running.`,
      support:
        others > 0
          ? `${others} candidate variant${others === 1 ? " is" : "s are"} waiting in Flagsmith. Starting a rollout needs a named human.`
          : "Add a variant in Flagsmith to try a new prompt or model behind this flag.",
      tone: "neutral",
      state: "No rollout",
    };
  }

  if (r.mode === "experiment" && r.state !== "rolled_back" && r.state !== "paused") {
    const w = r.steps[0] ?? r.currentWeight;
    return {
      title: `Flagsmith experiment #${r.experimentId ?? "—"} is splitting traffic ${100 - w}/${w} between ${ctrl} and ${cand}.`,
      support: "Flagsmith decides the winner. Reins watches quality, cost, latency and errors and stops the experiment if the candidate gets worse.",
      tone: "good",
      state: "Experiment running",
    };
  }

  switch (r.state) {
    case "rolled_back": {
      const at = weightAt(r);
      if (breach) {
        return {
          title: `Reins rolled back ${cand} at ${at}% because ${reasonPhrase(breach)}.`,
          support: tradeoffSentence(reading.control, reading.candidate) ?? "Control serves 100% again. A human resolves the incident before the next attempt.",
          tone: "coral",
          state: "Rolled back",
        };
      }
      return {
        title: `The candidate was rolled back at ${at}%. Control serves 100% again.`,
        support: "A human resolves the incident before the next attempt.",
        tone: "coral",
        state: "Rolled back",
      };
    }
    case "draft":
      return {
        title: `A rollout of ${cand} is drafted and waits for a human to start it at ${r.steps[0] ?? 0}%.`,
        support: `Steps ${r.steps.join(" → ")}%. Every step up needs a named approval.`,
        tone: "neutral",
        state: "Draft",
      };
    case "paused":
      if (driftDiffs && driftDiffs.length > 0) {
        return {
          title: `Paused at ${r.currentWeight}%: someone changed the flag in Flagsmith outside Reins.`,
          support: `${driftDiffs.join("; ")}. Nothing was reverted. Resume accepts the new state.`,
          tone: "warn",
          state: "Paused · drift",
        };
      }
      return {
        title: `Paused at ${r.currentWeight}%. Traffic stays where it is until a human resumes.`,
        support: "The guard keeps watching and can still roll back.",
        tone: "warn",
        state: "Paused",
      };
    case "done":
      return {
        title: `This rollout is closed.`,
        support: "Start a new one to ship the next candidate.",
        tone: "neutral",
        state: "Done",
      };
    case "canary":
    case "ramp":
    case "full": {
      const w = r.currentWeight;
      const next = r.steps[r.stepIndex + 1];
      const label = r.state === "canary" ? "Canary" : r.state === "ramp" ? "Ramp" : "Full rollout";
      if (evaluation?.verdict === "breach" && breach) {
        return {
          title: `${cand} is breaching at ${w}%: ${reasonPhrase(breach)}. Reins is rolling it back.`,
          support: tradeoffSentence(reading.control, reading.candidate),
          tone: "coral",
          state: label,
        };
      }
      if (evaluation?.verdict === "insufficient_data") {
        const runs = reading.candidate?.scoredRuns ?? 0;
        return {
          title: `${cand} serves ${w}% of traffic. Reins is still collecting evidence.`,
          support: `${runs} of ${r.thresholds.minScoredRuns} scored answers so far. No verdict until there are enough.`,
          tone: "warn",
          state: label,
        };
      }
      const q =
        reading.control?.meanScore != null && reading.candidate?.meanScore != null
          ? ` Quality ${fmtScore(reading.candidate.meanScore)} vs ${fmtScore(reading.control.meanScore)}.`
          : "";
      const near =
        reading.control && reading.candidate
          ? overallStatus([
              qualityDelta(reading.control, reading.candidate, r.thresholds),
              errorRateDelta(reading.control, reading.candidate, r.thresholds),
              latencyDelta(reading.control, reading.candidate, r.thresholds),
              costDelta(reading.control, reading.candidate, r.thresholds),
            ]) === "approaching"
          : false;
      if (near) {
        return {
          title: `${cand} serves ${w}% of traffic. It is inside the limits, but close to one.${q}`,
          support: next !== undefined ? `Going to ${next}% waits for a human approval. Watch the coral reading below.` : null,
          tone: "warn",
          state: label,
        };
      }
      return {
        title: `${cand} serves ${w}% of traffic and is holding up against ${ctrl}.${q}`,
        support:
          r.state === "full"
            ? "A human finalizes to make it the new control."
            : next !== undefined
              ? `Going to ${next}% waits for a human approval.`
              : null,
        tone: "good",
        state: label,
      };
    }
  }
}

/** One-line state for the configs list. `reason` comes from a lazily-fetched detail. */
export function listSentence(
  c: ConfigSummary,
  reason?: Reason | null,
  quality?: { candidate: number; control: number } | null,
): { text: string; tone: Headline["tone"] } {
  const r = c.rollout;
  const q = quality ? `: quality ${fmtScore(quality.candidate)} vs ${fmtScore(quality.control)} so far` : "";
  if (!r) {
    const others = c.variants.filter((v) => v.key !== "control").length;
    return {
      text: others > 0 ? `No rollout running. ${others} variant${others === 1 ? "" : "s"} ready in Flagsmith.` : "No rollout running. Control only.",
      tone: "neutral",
    };
  }
  if (r.mode === "experiment" && r.state !== "rolled_back") {
    const w = r.steps[0] ?? r.currentWeight;
    return { text: `Experiment running ${100 - w}/${w}`, tone: "good" };
  }
  switch (r.state) {
    case "rolled_back":
      return {
        text: reason
          ? `Rolled back at ${weightAt(r)}%: ${RULE_NOUN[reason.rule]} ${fmtReasonPair(reason)}`
          : `Rolled back at ${weightAt(r)}%. Incident open.`,
        tone: "coral",
      };
    case "draft":
      return { text: `Draft rollout, waiting for a human to start it`, tone: "neutral" };
    case "paused":
      return { text: `Paused at ${r.currentWeight}%${q}`, tone: "warn" };
    case "canary":
      return { text: q ? `Canary at ${r.currentWeight}%${q}` : `Canary at ${r.currentWeight}%, guard watching`, tone: "good" };
    case "ramp":
      return { text: `Ramping, at ${r.currentWeight}%${q}`, tone: "good" };
    case "full":
      return { text: q ? `Candidate at 100%${q}` : `Candidate at 100%, waiting to finalize`, tone: "good" };
    case "done":
      return { text: "Rollout closed", tone: "neutral" };
  }
}

function fmtReasonPair(r: Reason): string {
  const f = r.rule === "quality" ? fmtScore : r.rule === "latency" ? fmtMs : r.rule === "cost" ? fmtCost : r.rule === "error_rate" ? fmtRate : (n: number) => String(n);
  return `${f(r.candidateValue)} vs ${f(r.controlValue)}`;
}

/** Demo features first, in a fixed order; the rest alphabetically. */
export const DEMO_FEATURES = ["ai_live_demo", "ai_hero_demo"];

/** Flags used to test Reins itself during development. */
export const TEST_FEATURES = ["ai_probe", "ai_guard_demo"];

/** ai_kk_* flags were created by the Track 04 agent skill's migration. */
export function isMigrated(name: string): boolean {
  return name.startsWith("ai_kk_");
}

export function groupConfigs(configs: ConfigSummary[]): {
  demo: ConfigSummary[];
  other: ConfigSummary[];
  test: ConfigSummary[];
} {
  const demo = DEMO_FEATURES.map((n) => configs.find((c) => c.name === n)).filter((c): c is ConfigSummary => !!c);
  const rest = configs.filter((c) => !DEMO_FEATURES.includes(c.name)).sort((a, b) => a.name.localeCompare(b.name));
  return {
    demo,
    other: rest.filter((c) => !TEST_FEATURES.includes(c.name)),
    test: rest.filter((c) => TEST_FEATURES.includes(c.name)),
  };
}

/** "12 min ago" style relative time. */
export function fmtAgo(iso: string, now = Date.now()): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "—";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}
