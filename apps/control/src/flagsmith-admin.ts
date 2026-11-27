/**
 * Flagsmith Admin API client. Uses exactly the calls verified against the live instance in
 * docs/infra.md (see gotchas #2–#5). Auth is `Authorization: Api-Key <master key>`; the key is
 * never logged — errors carry method, path, status and a response-body snippet only.
 */

export class FlagsmithApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly method: string,
    public readonly path: string,
    public readonly bodySnippet: string,
  ) {
    super(`Flagsmith ${method} ${path} → ${status}: ${bodySnippet}`);
    this.name = "FlagsmithApiError";
  }
}

/**
 * The experiment was already completed with a DIFFERENT decision than the one requested
 * (L5). Callers must surface this to a human, not silently treat it as success.
 */
export class ExperimentConflictError extends Error {
  constructor(
    public readonly experimentId: number,
    public readonly requested: string,
    public readonly actual: string,
  ) {
    super(
      `experiment ${experimentId} already completed with decision "${actual}", ` +
        `requested "${requested}" — conflict needs a human`,
    );
    this.name = "ExperimentConflictError";
  }
}

export interface MvOption {
  id: number;
  key: string | null;
  string_value: string | null;
  default_percentage_allocation: number;
  type: string;
  feature: number;
}

export interface FeatureSummary {
  id: number;
  name: string;
  default_enabled: boolean;
  tags: number[];
}

export interface FeatureDetail extends FeatureSummary {
  initial_value: string | null;
  multivariate_options: MvOption[];
  project: number;
}

export interface MvStateValue {
  id: number;
  multivariate_feature_option: number;
  percentage_allocation: number;
}

export interface FeatureStateRow {
  id: number;
  feature: number;
  environment: number;
  enabled: boolean;
  identity: number | null;
  feature_segment: number | null;
  feature_state_value: string | null;
  multivariate_feature_state_values: MvStateValue[];
}

export interface Tag {
  id: number;
  label: string;
  color?: string;
}

export interface HealthProvider {
  name: string;
  project: number;
  webhook_url: string;
}

export interface ExperimentMetric {
  id: number;
  name: string;
  aggregation: string;
  direction: string;
  definition: { version: number; event: string };
}

export interface Experiment {
  id: number;
  name: string;
  feature: number;
  status?: string;
  [k: string]: unknown;
}

export interface FlagsmithAdminOptions {
  /** Base API URL, e.g. "https://reins-flagsmith.fly.dev/api/v1/". */
  apiUrl: string;
  /** Organisation master API key (sent as `Api-Key`); never logged. */
  apiKey: string;
  projectId: number;
  fetch?: typeof fetch;
  /** Per-request timeout. Default 10 s. */
  timeoutMs?: number;
}

/**
 * The subset of the Admin API the control service uses. `FlagsmithAdmin` implements it over
 * HTTP; tests inject fakes. Kept in sync with the class below.
 */
export interface AdminApi {
  listAiFeatures(): Promise<FeatureSummary[]>;
  getFeature(featureId: number): Promise<FeatureDetail>;
  getFeatureByName(name: string): Promise<FeatureDetail | null>;
  listTags(): Promise<Tag[]>;
  createMvOption(
    featureId: number,
    opts: { stringValue: string; key: string; percentageAllocation?: number },
  ): Promise<MvOption>;
  getEnvFeatureState(envKey: string, featureId: number): Promise<FeatureStateRow>;
  putFeatureState(
    envKey: string,
    row: FeatureStateRow,
    overrides: {
      enabled?: boolean;
      controlValue?: string;
      weights?: Map<number, number>;
    },
  ): Promise<FeatureStateRow>;
  setOptionWeight(
    envKey: string,
    row: FeatureStateRow,
    optionId: number,
    weight: number,
  ): Promise<FeatureStateRow>;
  findOrCreateHealthProvider(): Promise<HealthProvider>;
  postHealthEvent(
    webhookUrl: string,
    event: {
      feature: string;
      environment: string;
      status: "healthy" | "unhealthy";
      textBlocks: { text: string; title?: string }[];
      urlBlocks?: { url: string; title?: string }[];
    },
  ): Promise<void>;
  listMetrics(envKey: string): Promise<ExperimentMetric[]>;
  ensureQualityMetric(envKey: string, name: string, event: string): Promise<ExperimentMetric>;
  createExperiment(
    envKey: string,
    body: {
      feature: number;
      name: string;
      hypothesis: string;
      metrics: { metric: number; expected_direction: "increase" | "decrease" }[];
      experiment_rollout: {
        enabled: boolean;
        rollout_percentage: number;
        feature_state_value: { type: "string"; value: string };
        multivariate_feature_state_values: {
          multivariate_feature_option: number;
          percentage_allocation: number;
        }[];
      };
    },
  ): Promise<Experiment>;
  getExperiment(envKey: string, experimentId: number): Promise<Experiment>;
  startExperiment(envKey: string, experimentId: number): Promise<void>;
  pauseExperiment(envKey: string, experimentId: number): Promise<void>;
  completeExperiment(
    envKey: string,
    experimentId: number,
    decision: "control" | "variant" | "disable",
    rolloutVariantOptionId?: number,
  ): Promise<void>;
  getExperimentResults(envKey: string, experimentId: number): Promise<unknown>;
  getExperimentExposures(envKey: string, experimentId: number): Promise<unknown>;
}

interface ListPage<T> {
  results?: T[];
  next?: string | null;
}

export class FlagsmithAdmin implements AdminApi {
  private readonly base: string;
  private readonly apiKey: string;
  private readonly projectId: number;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(opts: FlagsmithAdminOptions) {
    this.base = opts.apiUrl.replace(/\/+$/, "");
    this.apiKey = opts.apiKey;
    this.projectId = opts.projectId;
    this.fetchImpl = opts.fetch ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 10_000;
  }

  // ---------------------------------------------------------------------------
  // low level

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    /** Pre-authenticated absolute URL (Feature Health webhook — the signed path is the secret). */
    absoluteUrl?: string,
  ): Promise<T> {
    const url = absoluteUrl ?? `${this.base}${path}`;
    const headers: Record<string, string> = {};
    if (!absoluteUrl) {
      headers["Authorization"] = `Api-Key ${this.apiKey}`;
    }
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      throw new FlagsmithApiError(0, method, path, `network/timeout: ${String(e)}`);
    }
    const text = await res.text();
    if (res.status === 204) {
      return undefined as T;
    }
    let parsed: unknown = text;
    try {
      parsed = text === "" ? undefined : JSON.parse(text);
    } catch {
      // keep raw text
    }
    if (!res.ok) {
      const snippet = text.slice(0, 400);
      throw new FlagsmithApiError(res.status, method, path, snippet);
    }
    return parsed as T;
  }

  private async listAll<T>(path: string, maxPages = 20): Promise<T[]> {
    const out: T[] = [];
    let pagePath: string | null = path;
    let pages = 0;
    while (pagePath && pages < maxPages) {
      const page: ListPage<T> | T[] = await this.request<ListPage<T> | T[]>("GET", pagePath);
      if (Array.isArray(page)) {
        out.push(...page);
        break;
      }
      out.push(...(page.results ?? []));
      // Follow relative `next` URLs by extracting the path after /api/v1.
      const next: string | null = page.next ?? null;
      if (next) {
        const idx = next.indexOf("/api/v1");
        pagePath = idx >= 0 ? next.slice(idx + "/api/v1".length) : null;
      } else {
        pagePath = null;
      }
      pages += 1;
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // features & multivariate options

  /** All features in the project whose name starts with `ai_` (SPEC §3 convention). */
  async listAiFeatures(): Promise<FeatureSummary[]> {
    const all = await this.listAll<FeatureSummary>(`/projects/${this.projectId}/features/`);
    return all.filter((f) => f.name.startsWith("ai_"));
  }

  async getFeature(featureId: number): Promise<FeatureDetail> {
    return this.request<FeatureDetail>("GET", `/projects/${this.projectId}/features/${featureId}/`);
  }

  async getFeatureByName(name: string): Promise<FeatureDetail | null> {
    const all = await this.listAll<FeatureSummary>(
      `/projects/${this.projectId}/features/?name=${encodeURIComponent(name)}`,
    );
    const match = all.find((f) => f.name === name);
    if (!match) {
      return null;
    }
    return this.getFeature(match.id);
  }

  /** Project tags, used to map the `unhealthy` system tag id → label. */
  async listTags(): Promise<Tag[]> {
    return this.listAll<Tag>(`/projects/${this.projectId}/tags/`);
  }

  /**
   * Create a multivariate option. Gotcha #3: `key` is read-only at creation time, so this
   * creates the option and then sets the key with a full-body PUT (gotcha #2: PATCH 500s).
   */
  async createMvOption(
    featureId: number,
    opts: { stringValue: string; key: string; percentageAllocation?: number },
  ): Promise<MvOption> {
    const created = await this.request<MvOption>(
      "POST",
      `/projects/${this.projectId}/features/${featureId}/mv-options/`,
      {
        type: "unicode",
        feature: featureId,
        string_value: opts.stringValue,
        default_percentage_allocation: opts.percentageAllocation ?? 0,
      },
    );
    return this.request<MvOption>(
      "PUT",
      `/projects/${this.projectId}/features/${featureId}/mv-options/${created.id}/`,
      {
        type: "unicode",
        feature: featureId,
        string_value: opts.stringValue,
        default_percentage_allocation: opts.percentageAllocation ?? 0,
        key: opts.key,
      },
    );
  }

  // ---------------------------------------------------------------------------
  // environment feature states (weights)

  /**
   * The environment-default feature state row (identity null, feature_segment null) for one
   * feature in one environment (docs/infra.md Q5).
   */
  async getEnvFeatureState(envKey: string, featureId: number): Promise<FeatureStateRow> {
    const rows = await this.listAll<FeatureStateRow>(
      `/environments/${envKey}/featurestates/?feature=${featureId}`,
    );
    const row = rows.find((r) => r.identity === null && r.feature_segment === null);
    if (!row) {
      throw new FlagsmithApiError(
        404,
        "GET",
        `/environments/{env}/featurestates/?feature=${featureId}`,
        "no environment-default featurestate row (identity null, feature_segment null)",
      );
    }
    return row;
  }

  /**
   * Replace the environment-default weights. Gotcha #5: every multivariate value row must
   * carry its existing `id` or the PUT fails with a uniqueness 400. Allocations not mentioned
   * keep their current weight; control takes the unallocated remainder.
   */
  async putFeatureState(
    envKey: string,
    row: FeatureStateRow,
    overrides: {
      enabled?: boolean;
      controlValue?: string;
      weights?: Map<number, number>; // multivariate_feature_option id → percentage
    },
  ): Promise<FeatureStateRow> {
    const mvValues = row.multivariate_feature_state_values.map((v) => ({
      id: v.id,
      multivariate_feature_option: v.multivariate_feature_option,
      percentage_allocation: overrides.weights?.get(v.multivariate_feature_option) ??
        v.percentage_allocation,
    }));
    return this.request<FeatureStateRow>(
      "PUT",
      `/environments/${envKey}/featurestates/${row.id}/`,
      {
        enabled: overrides.enabled ?? row.enabled,
        feature: row.feature,
        environment: row.environment,
        feature_state_value: overrides.controlValue ?? row.feature_state_value,
        multivariate_feature_state_values: mvValues,
      },
    );
  }

  /** Set one option's weight (others unchanged). */
  async setOptionWeight(
    envKey: string,
    row: FeatureStateRow,
    optionId: number,
    weight: number,
  ): Promise<FeatureStateRow> {
    return this.putFeatureState(envKey, row, { weights: new Map([[optionId, weight]]) });
  }

  // ---------------------------------------------------------------------------
  // feature health (docs/infra.md Q3)

  /** Find-or-create the project's "Webhook" Feature Health provider. */
  async findOrCreateHealthProvider(): Promise<HealthProvider> {
    const providers = await this.listAll<HealthProvider>(
      `/projects/${this.projectId}/feature-health/providers/`,
    );
    const existing = providers.find((p) => p.name === "Webhook");
    if (existing) {
      return existing;
    }
    return this.request<HealthProvider>(
      "POST",
      `/projects/${this.projectId}/feature-health/providers/`,
      { name: "Webhook" },
    );
  }

  /**
   * Post a Feature Health event to the provider webhook. Gotcha #4: `reason` must contain
   * BOTH `text_blocks` and `url_blocks` (empty arrays fine) or the call 400s.
   */
  async postHealthEvent(
    webhookUrl: string,
    event: {
      feature: string;
      environment: string;
      status: "healthy" | "unhealthy";
      textBlocks: { text: string; title?: string }[];
      urlBlocks?: { url: string; title?: string }[];
    },
  ): Promise<void> {
    await this.request<unknown>(
      "POST",
      "/feature-health/<webhook>", // display path for errors; the signed URL stays out of messages
      {
        feature: event.feature,
        environment: event.environment,
        status: event.status,
        reason: {
          text_blocks: event.textBlocks,
          url_blocks: event.urlBlocks ?? [],
        },
      },
      webhookUrl,
    );
  }

  // ---------------------------------------------------------------------------
  // experimentation (docs.flagsmith.com/experimentation + infra.md Q2)

  async listMetrics(envKey: string): Promise<ExperimentMetric[]> {
    return this.listAll<ExperimentMetric>(`/environments/${envKey}/experiment-metrics/`);
  }

  /**
   * Find-or-create a Mean, higher-is-better metric for `event` (e.g. `ai_<key>__quality`).
   * Metrics must exist before an experiment can reference them.
   */
  async ensureQualityMetric(envKey: string, name: string, event: string): Promise<ExperimentMetric> {
    const existing = (await this.listMetrics(envKey)).find((m) => m.name === name);
    if (existing) {
      return existing;
    }
    return this.request<ExperimentMetric>("POST", `/environments/${envKey}/experiment-metrics/`, {
      name,
      aggregation: "mean",
      direction: "up",
      definition: { version: 1, event },
    });
  }

  async createExperiment(
    envKey: string,
    body: {
      feature: number;
      name: string;
      hypothesis: string;
      metrics: { metric: number; expected_direction: "increase" | "decrease" }[];
      experiment_rollout: {
        enabled: boolean;
        rollout_percentage: number;
        feature_state_value: { type: "string"; value: string };
        multivariate_feature_state_values: {
          multivariate_feature_option: number;
          percentage_allocation: number;
        }[];
      };
    },
  ): Promise<Experiment> {
    return this.request<Experiment>("POST", `/environments/${envKey}/experiments/`, body);
  }

  async getExperiment(envKey: string, experimentId: number): Promise<Experiment> {
    return this.request<Experiment>("GET", `/environments/${envKey}/experiments/${experimentId}/`);
  }

  async startExperiment(envKey: string, experimentId: number): Promise<void> {
    await this.request<unknown>(
      "POST",
      `/environments/${envKey}/experiments/${experimentId}/start/`,
    );
  }

  async pauseExperiment(envKey: string, experimentId: number): Promise<void> {
    await this.request<unknown>(
      "POST",
      `/environments/${envKey}/experiments/${experimentId}/pause/`,
    );
  }

  /**
   * Complete an experiment. `control` zeroes all option weights; `variant` ships the winning
   * option (rollout_variant = multivariate option id) at 100 %. Idempotent: an experiment
   * already completed with the SAME decision is a no-op; a DIFFERENT prior decision throws
   * ExperimentConflictError (L5) so the conflict is surfaced, never silently swallowed.
   */
  async completeExperiment(
    envKey: string,
    experimentId: number,
    decision: "control" | "variant" | "disable",
    rolloutVariantOptionId?: number,
  ): Promise<void> {
    const body: Record<string, unknown> = { rollout_decision: decision };
    if (rolloutVariantOptionId !== undefined) {
      body["rollout_variant"] = rolloutVariantOptionId;
    }
    try {
      await this.request<unknown>(
        "POST",
        `/environments/${envKey}/experiments/${experimentId}/complete/`,
        body,
      );
    } catch (e) {
      if (e instanceof FlagsmithApiError && (e.status === 400 || e.status === 409)) {
        const exp = await this.getExperiment(envKey, experimentId);
        const status = String(exp.status ?? "").toLowerCase();
        if (status === "completed") {
          const prior = exp["rollout_decision"];
          if (typeof prior === "string" && prior !== "" && prior !== decision) {
            throw new ExperimentConflictError(experimentId, decision, prior);
          }
          return; // same decision (or unknown) — idempotent success
        }
      }
      throw e;
    }
  }

  async getExperimentResults(envKey: string, experimentId: number): Promise<unknown> {
    return this.request<unknown>(
      "GET",
      `/environments/${envKey}/experiments/${experimentId}/results/`,
    );
  }

  async getExperimentExposures(envKey: string, experimentId: number): Promise<unknown> {
    return this.request<unknown>(
      "GET",
      `/environments/${envKey}/experiments/${experimentId}/exposures/`,
    );
  }
}
