import { describe, expect, it, vi } from "vitest";
import { FlagsmithAdmin, FlagsmithApiError, type FeatureStateRow } from "../src/flagsmith-admin.js";

interface CapturedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: unknown;
}

/** Fetch fake: match on method + path substring, return canned JSON, capture the request. */
function fakeFetch(routes: [string, string, unknown, number?][]) {
  const calls: CapturedCall[] = [];
  const impl = async (input: unknown, init?: { method?: string; headers?: unknown; body?: unknown }) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, method, headers, body });
    const u = new URL(url);
    const pathWithQuery = u.pathname + u.search;
    for (const [m, match, payload, status] of routes) {
      if (method === m && pathWithQuery.includes(match)) {
        return new Response(payload === undefined ? undefined : JSON.stringify(payload), {
          status: status ?? 200,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    return new Response(JSON.stringify({ detail: "no route" }), { status: 404 });
  };
  return { calls, impl: impl as unknown as typeof fetch };
}

const ADMIN_OPTS = {
  apiUrl: "https://flagsmith.example.com/api/v1/",
  apiKey: "ser-secret-master-key",
  projectId: 42,
};

describe("FlagsmithAdmin — feature states / weights", () => {
  const featureStateRow: FeatureStateRow = {
    id: 900,
    feature: 7,
    environment: 3,
    enabled: true,
    identity: null,
    feature_segment: null,
    feature_state_value: "{\"reins\":1}",
    multivariate_feature_state_values: [
      { id: 55, multivariate_feature_option: 1001, percentage_allocation: 25 },
      { id: 56, multivariate_feature_option: 1002, percentage_allocation: 0 },
    ],
  };

  it("picks the environment-default row (identity null, feature_segment null)", async () => {
    const { calls, impl } = fakeFetch([
      [
        "GET",
        "/environments/DEVKEY/featurestates/?feature=7",
        {
          results: [
            { ...featureStateRow, id: 901, identity: 12 },
            { ...featureStateRow, id: 902, feature_segment: 4 },
            featureStateRow,
          ],
        },
      ],
    ]);
    const admin = new FlagsmithAdmin({ ...ADMIN_OPTS, fetch: impl });
    const row = await admin.getEnvFeatureState("DEVKEY", 7);
    expect(row.id).toBe(900);
    expect(calls[0]!.headers["Authorization"]).toBe("Api-Key ser-secret-master-key");
  });

  it("PUTs weights with every mv-value id (gotcha #5) and preserves the control value", async () => {
    const { calls, impl } = fakeFetch([
      ["PUT", "/environments/DEVKEY/featurestates/900/", featureStateRow],
    ]);
    const admin = new FlagsmithAdmin({ ...ADMIN_OPTS, fetch: impl });
    await admin.setOptionWeight("DEVKEY", featureStateRow, 1001, 0);
    const call = calls[0]!;
    expect(call.method).toBe("PUT");
    const body = call.body as {
      enabled: boolean;
      feature: number;
      environment: number;
      feature_state_value: string;
      multivariate_feature_state_values: {
        id: number;
        multivariate_feature_option: number;
        percentage_allocation: number;
      }[];
    };
    expect(body.enabled).toBe(true);
    expect(body.feature).toBe(7);
    expect(body.environment).toBe(3);
    expect(body.feature_state_value).toBe("{\"reins\":1}");
    expect(body.multivariate_feature_state_values).toEqual([
      { id: 55, multivariate_feature_option: 1001, percentage_allocation: 0 },
      { id: 56, multivariate_feature_option: 1002, percentage_allocation: 0 },
    ]);
  });

  it("finalize PUT swaps the control value and zeroes the candidate weight", async () => {
    const { calls, impl } = fakeFetch([
      ["PUT", "/environments/DEVKEY/featurestates/900/", featureStateRow],
    ]);
    const admin = new FlagsmithAdmin({ ...ADMIN_OPTS, fetch: impl });
    await admin.putFeatureState("DEVKEY", featureStateRow, {
      controlValue: "{\"reins\":1,\"variant\":\"control\"}",
      weights: new Map([[1001, 0]]),
    });
    const body = calls[0]!.body as { feature_state_value: string };
    expect(body.feature_state_value).toBe("{\"reins\":1,\"variant\":\"control\"}");
  });
});

describe("FlagsmithAdmin — mv options (gotchas #2–3)", () => {
  it("creates the option, then sets the key with a full-body PUT", async () => {
    const { calls, impl } = fakeFetch([
      [
        "POST",
        "/projects/42/features/7/mv-options/",
        { id: 1001, key: null, type: "unicode", feature: 7, string_value: "v", default_percentage_allocation: 0 },
        201,
      ],
      [
        "PUT",
        "/projects/42/features/7/mv-options/1001/",
        { id: 1001, key: "candidate", type: "unicode", feature: 7, string_value: "v", default_percentage_allocation: 0 },
      ],
    ]);
    const admin = new FlagsmithAdmin({ ...ADMIN_OPTS, fetch: impl });
    const option = await admin.createMvOption(7, { stringValue: "v", key: "candidate" });
    expect(option.key).toBe("candidate");
    const [create, setKey] = calls;
    expect(create!.method).toBe("POST");
    expect((create!.body as Record<string, unknown>)["key"]).toBeUndefined();
    expect(setKey!.method).toBe("PUT"); // PATCH 500s on this version
    expect(setKey!.body).toMatchObject({
      type: "unicode",
      feature: 7,
      string_value: "v",
      default_percentage_allocation: 0,
      key: "candidate",
    });
  });
});

describe("FlagsmithAdmin — feature health (gotcha #4)", () => {
  it("finds the existing Webhook provider or creates it", async () => {
    const { calls, impl } = fakeFetch([
      [
        "GET",
        "/projects/42/feature-health/providers/",
        { results: [{ name: "Webhook", project: 42, webhook_url: "https://flagsmith.example.com/api/v1/feature-health/abc/" }] },
      ],
    ]);
    const admin = new FlagsmithAdmin({ ...ADMIN_OPTS, fetch: impl });
    const provider = await admin.findOrCreateHealthProvider();
    expect(provider.webhook_url).toContain("/feature-health/");
    expect(calls).toHaveLength(1);

    const { calls: calls2, impl: impl2 } = fakeFetch([
      ["GET", "/projects/42/feature-health/providers/", { results: [] }],
      [
        "POST",
        "/projects/42/feature-health/providers/",
        { name: "Webhook", project: 42, webhook_url: "https://flagsmith.example.com/api/v1/feature-health/new/" },
        201,
      ],
    ]);
    const admin2 = new FlagsmithAdmin({ ...ADMIN_OPTS, fetch: impl2 });
    const created = await admin2.findOrCreateHealthProvider();
    expect(created.webhook_url).toContain("/feature-health/new/");
    expect(calls2[1]!.body).toEqual({ name: "Webhook" });
  });

  it("posts events with BOTH text_blocks and url_blocks", async () => {
    const { calls, impl } = fakeFetch([["POST", "/feature-health/signed-path/", {}]]);
    const admin = new FlagsmithAdmin({ ...ADMIN_OPTS, fetch: impl });
    await admin.postHealthEvent("https://flagsmith.example.com/api/v1/feature-health/signed-path/", {
      feature: "ai_demo",
      environment: "Development",
      status: "unhealthy",
      textBlocks: [{ title: "guardrail: quality", text: "quality 0.52 vs 0.88, threshold −0.10" }],
    });
    const call = calls[0]!;
    expect(call.body).toEqual({
      feature: "ai_demo",
      environment: "Development",
      status: "unhealthy",
      reason: {
        text_blocks: [{ title: "guardrail: quality", text: "quality 0.52 vs 0.88, threshold −0.10" }],
        url_blocks: [],
      },
    });
    // Webhook URL is pre-authenticated: no Api-Key header.
    expect(call.headers["Authorization"]).toBeUndefined();
  });
});

describe("FlagsmithAdmin — experiments", () => {
  it("creates the metric with mean/up and the exact event name", async () => {
    const { calls, impl } = fakeFetch([
      ["GET", "/environments/DEVKEY/experiment-metrics/", { results: [] }],
      [
        "POST",
        "/environments/DEVKEY/experiment-metrics/",
        { id: 31, name: "ai_demo__quality", aggregation: "mean", direction: "up", definition: { version: 1, event: "ai_demo__quality" } },
        201,
      ],
    ]);
    const admin = new FlagsmithAdmin({ ...ADMIN_OPTS, fetch: impl });
    const metric = await admin.ensureQualityMetric("DEVKEY", "ai_demo__quality", "ai_demo__quality");
    expect(metric.id).toBe(31);
    expect(calls[1]!.body).toEqual({
      name: "ai_demo__quality",
      aggregation: "mean",
      direction: "up",
      definition: { version: 1, event: "ai_demo__quality" },
    });
  });

  it("reuses an existing metric (idempotent)", async () => {
    const { calls, impl } = fakeFetch([
      [
        "GET",
        "/environments/DEVKEY/experiment-metrics/",
        { results: [{ id: 31, name: "ai_demo__quality", aggregation: "mean", direction: "up", definition: { version: 1, event: "ai_demo__quality" } }] },
      ],
    ]);
    const admin = new FlagsmithAdmin({ ...ADMIN_OPTS, fetch: impl });
    const metric = await admin.ensureQualityMetric("DEVKEY", "ai_demo__quality", "ai_demo__quality");
    expect(metric.id).toBe(31);
    expect(calls).toHaveLength(1);
  });

  it("creates an experiment with the documented rollout payload", async () => {
    const { calls, impl } = fakeFetch([
      ["POST", "/environments/DEVKEY/experiments/", { id: 77, status: "draft" }, 201],
    ]);
    const admin = new FlagsmithAdmin({ ...ADMIN_OPTS, fetch: impl });
    await admin.createExperiment("DEVKEY", {
      feature: 7,
      name: "reins: ai_demo candidate",
      hypothesis: "no regression",
      metrics: [{ metric: 31, expected_direction: "increase" }],
      experiment_rollout: {
        enabled: true,
        rollout_percentage: 100,
        feature_state_value: { type: "string", value: "control" },
        multivariate_feature_state_values: [
          { multivariate_feature_option: 1001, percentage_allocation: 50 },
        ],
      },
    });
    expect(calls[0]!.body).toEqual({
      feature: 7,
      name: "reins: ai_demo candidate",
      hypothesis: "no regression",
      metrics: [{ metric: 31, expected_direction: "increase" }],
      experiment_rollout: {
        enabled: true,
        rollout_percentage: 100,
        feature_state_value: { type: "string", value: "control" },
        multivariate_feature_state_values: [
          { multivariate_feature_option: 1001, percentage_allocation: 50 },
        ],
      },
    });
  });

  it("completes with control and with variant", async () => {
    const { calls, impl } = fakeFetch([
      ["POST", "/environments/DEVKEY/experiments/77/complete/", {}],
    ]);
    const admin = new FlagsmithAdmin({ ...ADMIN_OPTS, fetch: impl });
    await admin.completeExperiment("DEVKEY", 77, "control");
    expect(calls[0]!.body).toEqual({ rollout_decision: "control" });
    await admin.completeExperiment("DEVKEY", 77, "variant", 1001);
    expect(calls[1]!.body).toEqual({ rollout_decision: "variant", rollout_variant: 1001 });
  });

  it("treats an already-completed experiment as success (retry-safe)", async () => {
    const impl = (async (input: unknown, init?: { method?: string; body?: unknown }) => {
      const url = new URL(String(input));
      if (init?.method === "POST" && url.pathname.includes("/complete/")) {
        return new Response(JSON.stringify({ detail: "experiment already completed" }), { status: 400 });
      }
      if (url.pathname.includes("/experiments/77/")) {
        return new Response(JSON.stringify({ id: 77, status: "completed" }), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;
    const admin = new FlagsmithAdmin({ ...ADMIN_OPTS, fetch: impl });
    await expect(admin.completeExperiment("DEVKEY", 77, "control")).resolves.toBeUndefined();
  });
});

describe("FlagsmithAdmin — errors and misc", () => {
  it("throws FlagsmithApiError with status and NEVER the api key", async () => {
    const { impl } = fakeFetch([]);
    const admin = new FlagsmithAdmin({ ...ADMIN_OPTS, fetch: impl });
    const err = await admin.getFeature(7).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FlagsmithApiError);
    expect((err as FlagsmithApiError).status).toBe(404);
    expect((err as Error).message).not.toContain("ser-secret-master-key");
  });

  it("follows pagination", async () => {
    const impl = (async (input: unknown) => {
      const url = new URL(String(input));
      if (!url.searchParams.has("page")) {
        return new Response(
          JSON.stringify({
            results: [{ id: 1, name: "ai_one", default_enabled: true, tags: [] }],
            next: "https://flagsmith.example.com/api/v1/projects/42/features/?page=2",
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          results: [
            { id: 2, name: "ai_two", default_enabled: true, tags: [] },
            { id: 3, name: "other_feature", default_enabled: true, tags: [] },
          ],
          next: null,
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    const admin = new FlagsmithAdmin({ ...ADMIN_OPTS, fetch: impl });
    const features = await admin.listAiFeatures();
    expect(features.map((f) => f.name)).toEqual(["ai_one", "ai_two"]);
  });
});
