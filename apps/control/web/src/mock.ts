/**
 * Mock mode (`VITE_MOCK=1`): an in-memory control service that walks through a
 * scripted demo — canary at 5% → candidate quality drops → guard breach →
 * system rollback — so the console can be developed, screenshotted and demoed
 * without the backend. Fixture shapes follow docs/control-api.md exactly.
 */

import type {
  ApiClient,
  AuditEntry,
  ConfigDetailResponse,
  ConfigListResponse,
  ConfigSummary,
  CreateExperimentBody,
  CreateRolloutBody,
  Environment,
  Evaluation,
  ExperimentResults,
  Role,
  Rollout,
  RolloutAction,
  TimeseriesBucket,
  VariantStats,
} from "./api";
import { DEFAULT_THRESHOLDS } from "./api";

const CONTROL_VALUE = {
  reins: 1 as const,
  variant: "control",
  model: "claude-sonnet-5-5",
  prompt: "guard_demo@1",
  params: { temperature: 0.2, max_tokens: 500 },
};
const CANDIDATE_VALUE = {
  reins: 1 as const,
  variant: "candidate",
  model: "claude-haiku-4-5",
  prompt: "guard_demo@2",
  params: { max_tokens: 120 },
};

interface MockState {
  ticks: number;
  rollout: Rollout;
  audit: AuditEntry[];
  auditSeq: number;
}

function stats(
  runs: number,
  scoredRuns: number,
  meanScore: number | null,
  errorRate: number,
  p95LatencyMs: number,
  meanCostUsd: number | null,
): VariantStats {
  return { runs, scoredRuns, meanScore, errorRate, p95LatencyMs, meanCostUsd };
}

/** Scripted candidate quality over demo time (poll ticks, one every 3 s). */
function candidateQuality(tick: number): number {
  if (tick < 4) return 0.86;
  if (tick < 6) return 0.79;
  if (tick < 8) return 0.66;
  return 0.45;
}

function candidateRuns(tick: number): number {
  return Math.min(12 + tick * 9, 96);
}

function nowMinus(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

export function createMockApi(): ApiClient {
  const state: MockState = {
    ticks: 0,
    auditSeq: 5,
    rollout: {
      id: "mock-rollout-1",
      feature: "ai_guard_demo",
      environment: "Development",
      candidateKey: "candidate",
      mode: "rollout",
      experimentId: null,
      state: "canary",
      stepIndex: 0,
      steps: [5, 25, 50, 100],
      currentWeight: 5,
      thresholds: { ...DEFAULT_THRESHOLDS },
      windowMinutes: 10,
      pendingAction: null,
      lastError: null,
      createdBy: "sudhi",
      createdAt: nowMinus(40),
      updatedAt: nowMinus(30),
    },
    audit: [
      {
        id: 1,
        rolloutId: "mock-rollout-1",
        feature: "ai_guard_demo",
        environment: "Development",
        ts: nowMinus(40),
        actor: "sudhi",
        action: "create_rollout",
        details: { candidateKey: "candidate", steps: [5, 25, 50, 100] },
      },
      {
        id: 2,
        rolloutId: "mock-rollout-1",
        feature: "ai_guard_demo",
        environment: "Development",
        ts: nowMinus(30),
        actor: "sudhi",
        action: "start",
        details: { weight: 5 },
      },
    ],
  };

  function breached(): boolean {
    return state.ticks >= 8;
  }
  function rolledBack(): boolean {
    return state.rollout.state === "rolled_back" || state.rollout.state === "done";
  }

  function pushSystemRollbackAudit(): void {
    if (state.audit.some((a) => a.action === "breach")) return;
    const reasons = evaluation().reasons;
    // Mirrors the guard loop: breach event (with evaluation) → rollback_applied (side effect).
    state.auditSeq += 1;
    state.audit.unshift({
      id: state.auditSeq,
      rolloutId: state.rollout.id,
      feature: "ai_guard_demo",
      environment: "Development",
      ts: new Date().toISOString(),
      actor: "system",
      action: "rollback_applied",
      details: { mode: "rollout" },
    });
    state.auditSeq += 1;
    state.audit.unshift({
      id: state.auditSeq,
      rolloutId: state.rollout.id,
      feature: "ai_guard_demo",
      environment: "Development",
      ts: new Date().toISOString(),
      actor: "system",
      action: "breach",
      details: {
        from: "canary",
        to: "rolled_back",
        stepIndex: 0,
        mode: "rollout",
        evaluation: { verdict: "breach", reasons },
      },
    });
  }

  function evaluation(): Evaluation {
    const t = state.rollout.thresholds;
    const q = candidateQuality(state.ticks);
    const runs = candidateRuns(state.ticks);
    if (rolledBack() && breached()) {
      return {
        verdict: "breach",
        reasons: [
          {
            rule: "quality",
            message: `quality ${q.toFixed(2)} vs 0.88, threshold −${t.qualityDrop.toFixed(2)}`,
            controlValue: 0.88,
            candidateValue: q,
            threshold: t.qualityDrop,
          },
        ],
      };
    }
    if (runs < t.minRuns) {
      return {
        verdict: "insufficient_data",
        reasons: [
          {
            rule: "min_runs",
            message: `candidate has ${runs}/${t.minRuns} runs in window`,
            controlValue: 120,
            candidateValue: runs,
            threshold: t.minRuns,
          },
        ],
      };
    }
    if (breached()) {
      return {
        verdict: "breach",
        reasons: [
          {
            rule: "quality",
            message: `quality ${q.toFixed(2)} vs 0.88, threshold −${t.qualityDrop.toFixed(2)}`,
            controlValue: 0.88,
            candidateValue: q,
            threshold: t.qualityDrop,
          },
        ],
      };
    }
    return { verdict: "healthy", reasons: [] };
  }

  function candidateStats(): VariantStats {
    // D10: cheaper and faster, but quietly worse — only quality breaches.
    const runs = candidateRuns(state.ticks);
    const q = candidateQuality(state.ticks);
    const ratio = state.rollout.currentWeight / Math.max(1, 100 - state.rollout.currentWeight);
    const scaled = Math.round(120 * ratio);
    const n = rolledBack() ? Math.min(runs, 60) : Math.max(scaled, runs);
    return stats(n, n, q, 0.0, 1370, 0.00032);
  }

  function controlStats(): VariantStats {
    return stats(120, 120, 0.88, 0.0, 2040, 0.0031);
  }

  function timeseries(): TimeseriesBucket[] {
    const buckets: TimeseriesBucket[] = [];
    const now = Date.now();
    for (let i = 59; i >= 0; i--) {
      const ts = new Date(now - i * 60_000).toISOString();
      buckets.push({
        bucket: ts,
        variant: "control",
        runs: 2,
        meanScore: 0.88 + Math.sin(i / 6) * 0.01,
        errorRate: 0,
        p95LatencyMs: 2040 + Math.sin(i / 4) * 60,
        meanCostUsd: 0.0031,
      });
      const minutesAgo = i;
      let q: number | null = null;
      if (minutesAgo < 35) {
        // candidate went live ~35 min ago; quality falls off a cliff ~12 min ago
        // Recent minutes track the meter reading (candidateQuality); earlier ones sat near 0.86.
        const now = candidateQuality(state.ticks);
        q = minutesAgo < 8 ? now + Math.sin(i) * 0.01 : 0.86 + Math.sin(i / 2) * 0.01;
      }
      if (q !== null) {
        buckets.push({
          bucket: ts,
          variant: "candidate",
          runs: 1,
          meanScore: Math.round(q * 1000) / 1000,
          errorRate: 0,
          p95LatencyMs: 1370 + Math.sin(i / 3) * 40,
          meanCostUsd: 0.00032,
        });
      }
    }
    return buckets;
  }

  function summary(): ConfigSummary {
    const rb = rolledBack();
    const done = state.rollout.state === "done";
    return {
      id: 5,
      name: "ai_guard_demo",
      enabled: true,
      health: rb ? "unhealthy" : "healthy",
      variants: [
        {
          key: "control",
          optionId: null,
          weight: 100 - (rb ? 0 : state.rollout.currentWeight),
          value: { ok: true, value: CONTROL_VALUE },
          rawValue: JSON.stringify(CONTROL_VALUE),
        },
        {
          key: "candidate",
          optionId: 4,
          weight: rb ? 0 : state.rollout.currentWeight,
          value: { ok: true, value: CANDIDATE_VALUE },
          rawValue: JSON.stringify(CANDIDATE_VALUE),
        },
      ],
      rollout: done
        ? null
        : { ...state.rollout, currentWeight: rb ? 0 : state.rollout.currentWeight },
      rolloutActive: ["canary", "ramp", "full", "paused"].includes(state.rollout.state),
    };
  }

  const supportBot: ConfigSummary = {
    id: 6,
    name: "ai_support_bot",
    enabled: true,
    health: "healthy",
    variants: [
      {
        key: "control",
        optionId: null,
        weight: 100,
        value: {
          ok: true,
          value: {
            reins: 1,
            variant: "control",
            model: "claude-sonnet-5-5",
            prompt: "support_bot@1",
            params: { temperature: 0.2, max_tokens: 500 },
          },
        },
        rawValue: "{}",
      },
      {
        key: "candidate",
        optionId: 7,
        weight: 0,
        value: { ok: true, value: { reins: 1, variant: "candidate", model: "claude-haiku-4-5", prompt: "support_bot@1", params: { max_tokens: 300 } } },
        rawValue: "{}",
      },
      {
        key: "concise",
        optionId: 8,
        weight: 0,
        value: { ok: true, value: { reins: 1, variant: "concise", model: "claude-sonnet-5-5", prompt: "support_bot@3", params: { max_tokens: 200 } } },
        rawValue: "{}",
      },
    ],
    rollout: null,
    rolloutActive: false,
  };

  const live = rolledBackFixture({
    id: 37,
    name: "ai_live_demo",
    rolloutId: "mock-live-1",
    control: { model: "claude-sonnet-5-5", prompt: "support_bot@1", params: { temperature: 0.2, max_tokens: 500 } },
    candidate: { model: "claude-haiku-4-5", prompt: "support_bot@2", params: { max_tokens: 120 } },
    controlStats: stats(93, 93, 1, 0, 2040, 0.0031),
    candidateStats: stats(19, 19, 0.14, 0, 1370, 0.00032),
    minutesAgo: 95,
  });
  const hero = rolledBackFixture({
    id: 31,
    name: "ai_hero_demo",
    rolloutId: "mock-hero-1",
    control: { model: "acme/cloud-large", prompt: "support_bot@1", params: { temperature: 0.2, max_tokens: 500 } },
    candidate: { model: "acme/cloud-small", prompt: "support_bot@2", params: { temperature: 0.5, max_tokens: 120 } },
    controlStats: stats(240, 240, 0.91, 0, 1900, 0.0029),
    candidateStats: stats(64, 64, 0.62, 0, 900, 0.0004),
    minutesAgo: 400,
  });
  const kk: ConfigSummary = {
    id: 40,
    name: "ai_kk_courier",
    enabled: true,
    health: "healthy",
    variants: [
      {
        key: "control",
        optionId: null,
        weight: 100,
        value: { ok: true, value: { reins: 1, variant: "control", model: "claude-haiku-4-5", prompt: "kk_courier@1", params: { temperature: 0.8 } } },
        rawValue: "{}",
      },
    ],
    rollout: null,
    rolloutActive: false,
  };

  return {
    async whoami(): Promise<{ role: Role }> {
      return { role: "admin" }; // mock mode is always full-access
    },

    async listEnvironments(): Promise<{ environments: Environment[] }> {
      return {
        environments: [
          { name: "Development", key: "mock-dev-key" },
          { name: "Production", key: "mock-prod-key" },
        ],
      };
    },

    async listConfigs(env: string): Promise<ConfigListResponse> {
      return { environment: env, configs: [live.summary, hero.summary, summary(), supportBot, kk] };
    },

    async getConfig(feature: string, env: string): Promise<ConfigDetailResponse> {
      if (feature === live.summary.name) return live.detail(env);
      if (feature === hero.summary.name) return hero.detail(env);
      if (feature !== "ai_guard_demo") {
        return {
          feature: { id: 6, name: feature, enabled: true },
          environment: env,
          windowMinutes: 60,
          variants: (feature === kk.name ? kk : supportBot).variants.map((v) => ({
            ...v,
            stats: v.weight > 0 ? stats(48, 48, 0.91, 0, 1800, 0.0011) : stats(0, 0, null, 0, 0, null),
          })),
          stats: {},
          timeseries: [],
          evaluation: null,
          rollout: null,
          rolloutActive: false,
          warnings: [],
          audit: [],
        };
      }
      state.ticks += 1;
      if (breached() && !rolledBack()) {
        // The guard loop fires: weight to 0, feature unhealthy, audit entries.
        state.rollout = {
          ...state.rollout,
          state: "rolled_back",
          currentWeight: 0,
          updatedAt: new Date().toISOString(),
        };
        pushSystemRollbackAudit();
      }
      const control = controlStats();
      const candidate = candidateStats();
      const done = state.rollout.state === "done";
      const evalNow = evaluation();
      return {
        feature: { id: 5, name: "ai_guard_demo", enabled: true },
        environment: env,
        windowMinutes: 60,
        variants: [
          { ...summary().variants[0]!, stats: control },
          { ...summary().variants[1]!, stats: candidate },
        ],
        stats: { control, candidate },
        timeseries: timeseries(),
        evaluation: done ? null : { ...evalNow, evaluatedAt: new Date().toISOString() },
        rollout: done ? null : { ...state.rollout },
        rolloutActive: ["canary", "ramp", "full", "paused"].includes(state.rollout.state),
        warnings: [],
        audit: [...state.audit],
      };
    },

    async createRollout(feature: string, body: CreateRolloutBody) {
      state.rollout = {
        ...state.rollout,
        id: "mock-rollout-2",
        feature,
        environment: body.env,
        candidateKey: body.candidateKey,
        state: "draft",
        stepIndex: 0,
        steps: body.steps ?? [5, 25, 50, 100],
        thresholds: { ...DEFAULT_THRESHOLDS, ...body.thresholds },
        windowMinutes: body.windowMinutes ?? 10,
        currentWeight: 0,
        mode: "rollout",
        experimentId: null,
      };
      return { rollout: { ...state.rollout } };
    },

    async createExperiment(feature: string, body: CreateExperimentBody) {
      state.rollout = {
        ...state.rollout,
        id: "mock-rollout-exp",
        feature,
        environment: body.env,
        candidateKey: body.candidateKey,
        state: "full",
        stepIndex: 0,
        steps: [body.split],
        currentWeight: body.split,
        mode: "experiment",
        experimentId: 123,
      };
      return { rollout: { ...state.rollout }, experimentId: 123 };
    },

    async getRollout(id: string) {
      return {
        rollout: { ...state.rollout, id },
        audit: state.audit.filter((a) => a.rolloutId === id),
      };
    },

    async getExperimentResults(id: string): Promise<ExperimentResults> {
      void id;
      return {
        experimentId: 123,
        status: "running",
        results: { win_probability: 0.62, lift: 0.01 },
        exposures: { control: 60, candidate: 40 },
      };
    },

    async rolloutAction(id: string, action: RolloutAction) {
      const r = state.rollout;
      void id;
      switch (action) {
        case "start":
          state.rollout = {
            ...r,
            state: r.steps.length === 1 ? "full" : "canary",
            stepIndex: 0,
            currentWeight: r.steps[0] ?? 0,
          };
          break;
        case "approve": {
          const next = Math.min(r.stepIndex + 1, r.steps.length - 1);
          state.rollout = {
            ...r,
            state: next === r.steps.length - 1 ? "full" : "ramp",
            stepIndex: next,
            currentWeight: r.steps[next] ?? r.currentWeight,
          };
          break;
        }
        case "pause":
          state.rollout = { ...r, state: "paused" };
          break;
        case "resume":
          state.rollout = { ...r, state: r.stepIndex === r.steps.length - 1 ? "full" : r.stepIndex === 0 ? "canary" : "ramp" };
          break;
        case "rollback":
          state.rollout = { ...r, state: "rolled_back", currentWeight: 0 };
          break;
        case "finalize":
          state.rollout = { ...r, state: "done", currentWeight: 0 };
          break;
        case "resolve":
          state.rollout = { ...r, state: "done", currentWeight: 0 };
          break;
      }
      state.auditSeq += 1;
      // Server vocabulary: the event itself (human actor), then the applied side effect (system).
      const eventName = action === "rollback" ? "manual_rollback" : action;
      const applied =
        action === "start" || action === "approve"
          ? "set_weight_applied"
          : action === "rollback"
            ? "rollback_applied"
            : action === "finalize"
              ? "finalize_applied"
              : action === "resolve"
                ? "resolve_applied"
                : null;
      if (applied) {
        state.audit.unshift({
          id: state.auditSeq + 1,
          rolloutId: state.rollout.id,
          feature: state.rollout.feature,
          environment: state.rollout.environment,
          ts: new Date().toISOString(),
          actor: "system",
          action: applied,
          details: { mode: state.rollout.mode },
        });
        state.auditSeq += 1;
      }
      state.audit.unshift({
        id: state.auditSeq,
        rolloutId: state.rollout.id,
        feature: state.rollout.feature,
        environment: state.rollout.environment,
        ts: new Date().toISOString(),
        actor: "you",
        action: eventName,
        details: { mode: state.rollout.mode },
      });
      state.rollout = { ...state.rollout, updatedAt: new Date().toISOString() };
      return { rollout: { ...state.rollout } };
    },
  };
}


interface FixtureInput {
  id: number;
  name: string;
  rolloutId: string;
  control: { model: string; prompt: string; params: Record<string, unknown> };
  candidate: { model: string; prompt: string; params: Record<string, unknown> };
  controlStats: VariantStats;
  candidateStats: VariantStats;
  /** How long ago the rollout started. */
  minutesAgo: number;
}

/**
 * A finished incident, shaped like the live service after a guard rollback:
 * candidate at 0%, feature unhealthy, breach entry carrying the snapshot the
 * guard judged (the live window is empty by then).
 */
function rolledBackFixture(f: FixtureInput): { summary: ConfigSummary; detail: (env: string) => ConfigDetailResponse } {
  const thresholds = { ...DEFAULT_THRESHOLDS, minRuns: 15, minScoredRuns: 15 };
  const ctrlValue = { reins: 1 as const, variant: "control", ...f.control };
  const candValue = { reins: 1 as const, variant: "candidate", ...f.candidate };
  const t0 = f.minutesAgo;
  const rollout: Rollout = {
    id: f.rolloutId,
    feature: f.name,
    environment: "Development",
    candidateKey: "candidate",
    mode: "rollout",
    experimentId: null,
    state: "rolled_back",
    stepIndex: 0,
    steps: [20, 50, 100],
    currentWeight: 0,
    thresholds,
    windowMinutes: 5,
    pendingAction: null,
    lastError: null,
    createdBy: "sudhi",
    createdAt: nowMinus(t0),
    updatedAt: nowMinus(t0 - 3),
  };
  const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000));
  const evaluation: Evaluation = {
    verdict: "breach",
    evaluatedAt: nowMinus(t0 - 3),
    reasons: [
      {
        rule: "quality",
        message: `quality ${fmt(f.candidateStats.meanScore ?? 0)} vs ${fmt(f.controlStats.meanScore ?? 0)}, threshold -${thresholds.qualityDrop.toFixed(2)}`,
        controlValue: f.controlStats.meanScore ?? 0,
        candidateValue: f.candidateStats.meanScore ?? 0,
        threshold: thresholds.qualityDrop,
      },
    ],
  };
  const base = { rolloutId: f.rolloutId, feature: f.name, environment: "Development" };
  const audit: AuditEntry[] = [
    { ...base, id: 5, ts: nowMinus(t0 - 3), actor: "system", action: "rollback_applied", details: { mode: "rollout" } },
    {
      ...base,
      id: 4,
      ts: nowMinus(t0 - 2.98),
      actor: "system",
      action: "breach",
      details: { from: "canary", to: "rolled_back", stepIndex: 0, mode: "rollout", control: f.controlStats, candidate: f.candidateStats, evaluation },
    },
    { ...base, id: 3, ts: nowMinus(t0 - 0.4), actor: "system", action: "set_weight_applied", details: { weight: 20 } },
    { ...base, id: 2, ts: nowMinus(t0 - 0.35), actor: "sudhi", action: "start", details: { weight: 20 } },
    { ...base, id: 1, ts: nowMinus(t0), actor: "sudhi", action: "create_rollout", details: { candidateKey: "candidate", steps: [20, 50, 100] } },
  ];
  const variants = [
    { key: "control", optionId: null, weight: 100, value: { ok: true as const, value: ctrlValue }, rawValue: JSON.stringify(ctrlValue) },
    { key: "candidate", optionId: 9, weight: 0, value: { ok: true as const, value: candValue }, rawValue: JSON.stringify(candValue) },
  ];
  const timeseries: TimeseriesBucket[] = [];
  for (let m = t0; m >= t0 - 4; m--) {
    const bucket = nowMinus(m);
    timeseries.push({ bucket, variant: "control", runs: 20, meanScore: 1 - (m % 2) * 0.01, errorRate: 0, p95LatencyMs: f.controlStats.p95LatencyMs, meanCostUsd: f.controlStats.meanCostUsd });
    if (m <= t0 - 1)
      timeseries.push({ bucket, variant: "candidate", runs: 5, meanScore: (f.candidateStats.meanScore ?? 0) + (m % 2) * 0.03, errorRate: 0, p95LatencyMs: f.candidateStats.p95LatencyMs, meanCostUsd: f.candidateStats.meanCostUsd });
  }
  const summary: ConfigSummary = {
    id: f.id,
    name: f.name,
    enabled: true,
    health: "unhealthy",
    variants,
    rollout,
    rolloutActive: false,
  };
  return {
    summary,
    detail: (env) => ({
      feature: { id: f.id, name: f.name, enabled: true },
      environment: env,
      windowMinutes: Math.min(1440, Math.max(60, t0 + 5)),
      variants: variants.map((v) => ({ ...v, stats: v.key === "control" ? f.controlStats : f.candidateStats })),
      stats: {},
      timeseries,
      evaluation: { verdict: "insufficient_data", reasons: [], evaluatedAt: new Date().toISOString() },
      rollout: { ...rollout },
      rolloutActive: false,
      warnings: [],
      audit: [...audit],
    }),
  };
}
