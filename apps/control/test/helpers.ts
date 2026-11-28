import type { ControlConfig } from "../src/config.js";
import type {
  AdminApi,
  Experiment,
  ExperimentMetric,
  FeatureDetail,
  FeatureStateRow,
  FeatureSummary,
  HealthProvider,
  MvOption,
  Tag,
} from "../src/flagsmith-admin.js";

export function testConfig(overrides: Partial<ControlConfig> = {}): ControlConfig {
  return {
    databaseUrl: "postgres://unused",
    flagsmithApiUrl: "https://flagsmith.example.com/api/v1/",
    flagsmithAdminApiKey: "test-admin-key",
    flagsmithProjectId: 1,
    environments: [
      { name: "Development", key: "dev-env-key" },
      { name: "Production", key: "prod-env-key" },
    ],
    adminToken: "test-admin-token",
    viewerToken: "test-viewer-token",
    collectorKey: "test-collector-key",
    guardIntervalMs: 30_000,
    alertWebhookUrl: null,
    port: 0,
    ...overrides,
  };
}

export const CONTROL_VALUE = JSON.stringify({
  reins: 1,
  variant: "control",
  model: "demo/control",
  prompt: "demo@1",
});

export const CANDIDATE_VALUE = JSON.stringify({
  reins: 1,
  variant: "candidate",
  model: "demo/candidate",
  prompt: "demo@2",
});

export function aiFeature(overrides: Partial<FeatureDetail> = {}): FeatureDetail {
  return {
    id: 7,
    name: "ai_demo",
    initial_value: CONTROL_VALUE,
    default_enabled: true,
    tags: [],
    project: 1,
    multivariate_options: [
      {
        id: 1001,
        key: "candidate",
        string_value: CANDIDATE_VALUE,
        default_percentage_allocation: 0,
        type: "unicode",
        feature: 7,
      },
    ],
    ...overrides,
  };
}

export function featureStateRow(featureId = 7, optionId = 1001): FeatureStateRow {
  return {
    id: 900,
    feature: featureId,
    environment: 3,
    enabled: true,
    identity: null,
    feature_segment: null,
    feature_state_value: CONTROL_VALUE,
    multivariate_feature_state_values: [
      { id: 55, multivariate_feature_option: optionId, percentage_allocation: 0 },
    ],
  };
}

export interface WeightCall {
  optionId: number;
  weight: number;
}

export class FakeAdmin implements AdminApi {
  features: FeatureDetail[] = [aiFeature()];
  tags: Tag[] = [{ id: 1, label: "unhealthy" }];
  stateRow: FeatureStateRow = featureStateRow();
  weightCalls: WeightCall[] = [];
  putCalls: { controlValue?: string; weights?: Map<number, number> }[] = [];
  healthEvents: { feature: string; status: string; textBlocks: { text: string }[] }[] = [];
  metrics: ExperimentMetric[] = [];
  experiments: Experiment[] = [];
  startedExperiments: number[] = [];
  pausedExperiments: number[] = [];
  completedExperiments: { id: number; decision: string; variant?: number }[] = [];
  /** When set, completeExperiment throws ExperimentConflictError for this experiment id (L5). */
  conflictOnComplete: { id: number; requested: string; actual: string } | null = null;
  nextExperimentId = 500;
  /** Methods that throw on every call (simulated outage). */
  failAlways = new Set<string>();
  /** Methods that fail exactly once, then recover. */
  failOnce = new Set<string>();

  private shouldFail(method: string): boolean {
    if (this.failAlways.has(method)) {
      return true;
    }
    if (this.failOnce.has(method)) {
      this.failOnce.delete(method);
      return true;
    }
    return false;
  }

  async listAiFeatures(): Promise<FeatureSummary[]> {
    return this.features.map((f) => ({
      id: f.id,
      name: f.name,
      default_enabled: f.default_enabled,
      tags: f.tags,
    }));
  }

  async getFeature(featureId: number): Promise<FeatureDetail> {
    const f = this.features.find((x) => x.id === featureId);
    if (!f) throw new Error(`feature ${featureId} not found`);
    return f;
  }

  async getFeatureByName(name: string): Promise<FeatureDetail | null> {
    return this.features.find((x) => x.name === name) ?? null;
  }

  async listTags(): Promise<Tag[]> {
    return this.tags;
  }

  async createMvOption(): Promise<MvOption> {
    throw new Error("not used in tests");
  }

  async getEnvFeatureState(_envKey: string, featureId: number): Promise<FeatureStateRow> {
    if (this.shouldFail("getEnvFeatureState")) throw new Error("flagsmith down");
    return { ...this.stateRow, feature: featureId };
  }

  async putFeatureState(
    _envKey: string,
    row: FeatureStateRow,
    overrides: { controlValue?: string; weights?: Map<number, number> },
  ): Promise<FeatureStateRow> {
    if (this.shouldFail("putFeatureState")) throw new Error("flagsmith down");
    this.putCalls.push(overrides);
    // Behave like the real API: the PUT changes the stored state.
    if (overrides.controlValue !== undefined) {
      this.stateRow.feature_state_value = overrides.controlValue;
    }
    if (overrides.weights) {
      for (const v of this.stateRow.multivariate_feature_state_values) {
        const w = overrides.weights.get(v.multivariate_feature_option);
        if (w !== undefined) v.percentage_allocation = w;
      }
    }
    return row;
  }

  async setOptionWeight(
    _envKey: string,
    row: FeatureStateRow,
    optionId: number,
    weight: number,
  ): Promise<FeatureStateRow> {
    if (this.shouldFail("setOptionWeight")) throw new Error("flagsmith down");
    this.weightCalls.push({ optionId, weight });
    const v = this.stateRow.multivariate_feature_state_values.find(
      (x) => x.multivariate_feature_option === optionId,
    );
    if (v) v.percentage_allocation = weight; // realistic: the write sticks
    return row;
  }

  async findOrCreateHealthProvider(): Promise<HealthProvider> {
    return { name: "Webhook", project: 1, webhook_url: "https://flagsmith.example.com/wh/" };
  }

  async postHealthEvent(
    _url: string,
    event: { feature: string; status: string; textBlocks: { text: string }[] },
  ): Promise<void> {
    if (this.shouldFail("postHealthEvent")) throw new Error("flagsmith down");
    this.healthEvents.push(event);
  }

  async listMetrics(): Promise<ExperimentMetric[]> {
    return this.metrics;
  }

  async ensureQualityMetric(
    _env: string,
    name: string,
    event: string,
  ): Promise<ExperimentMetric> {
    const existing = this.metrics.find((m) => m.name === name);
    if (existing) return existing;
    const metric: ExperimentMetric = {
      id: this.metrics.length + 31,
      name,
      aggregation: "mean",
      direction: "up",
      definition: { version: 1, event },
    };
    this.metrics.push(metric);
    return metric;
  }

  async createExperiment(_env: string, body: Record<string, unknown>): Promise<Experiment> {
    if (this.shouldFail("createExperiment")) throw new Error("flagsmith down");
    const experiment: Experiment = {
      id: this.nextExperimentId++,
      ...(body as object),
      status: "draft",
    } as Experiment;
    this.experiments.push(experiment);
    return experiment;
  }

  async getExperiment(_env: string, id: number): Promise<Experiment> {
    const found = this.experiments.find((e) => e.id === id);
    if (!found) throw new Error(`experiment ${id} not found`);
    return found;
  }

  async startExperiment(_env: string, id: number): Promise<void> {
    if (this.shouldFail("startExperiment")) throw new Error("flagsmith down");
    this.startedExperiments.push(id);
    const exp = this.experiments.find((e) => e.id === id);
    if (exp) exp.status = "running";
  }

  async pauseExperiment(_env: string, id: number): Promise<void> {
    if (this.shouldFail("pauseExperiment")) throw new Error("flagsmith down");
    this.pausedExperiments.push(id);
    const exp = this.experiments.find((e) => e.id === id);
    if (exp) exp.status = "paused";
  }

  async completeExperiment(
    _env: string,
    id: number,
    decision: "control" | "variant" | "disable",
    variant?: number,
  ): Promise<void> {
    if (this.shouldFail("completeExperiment")) throw new Error("flagsmith down");
    if (this.conflictOnComplete && this.conflictOnComplete.id === id) {
      const { ExperimentConflictError } = await import("../src/flagsmith-admin.js");
      throw new ExperimentConflictError(id, this.conflictOnComplete.requested, this.conflictOnComplete.actual);
    }
    this.completedExperiments.push({ id, decision, variant });
    const exp = this.experiments.find((e) => e.id === id);
    if (exp) exp.status = "completed";
  }

  async getExperimentResults(): Promise<unknown> {
    return { variants: [{ variant: "control", conversion_rate: 0.8 }] };
  }

  async getExperimentExposures(): Promise<unknown> {
    return { control: 60, candidate: 40 };
  }
}
