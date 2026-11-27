import { describe, expect, it } from "vitest";
import { GuardLoop } from "../src/guard-loop.js";
import { buildApp } from "../src/server.js";
import { InMemoryStore } from "../src/store.js";
import { aiFeature, CANDIDATE_VALUE, CONTROL_VALUE, FakeAdmin, featureStateRow, testConfig } from "./helpers.js";

function makeApp() {
  const store = new InMemoryStore();
  const admin = new FakeAdmin();
  const config = testConfig();
  const guardLoop = new GuardLoop({
    store,
    admin,
    config,
    getHealthWebhookUrl: async () => "https://flagsmith.example.com/wh/",
  });
  const app = buildApp({ store, admin, config, guardLoop });
  return { app, store, admin, config };
}

const ADMIN = { Authorization: "Bearer test-admin-token" };
const ACTOR = { "X-Reins-Actor": "ada" };

function post(body?: unknown, headers: Record<string, string> = {}) {
  return {
    method: "POST" as const,
    headers: { "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  };
}

describe("API auth", () => {
  it("401s /api without the admin token", async () => {
    const { app } = makeApp();
    expect((await app.request("/api/environments")).status).toBe(401);
    expect(
      (await app.request("/api/configs?env=Development", { headers: { Authorization: "Bearer x" } }))
        .status,
    ).toBe(401);
  });

  it("403s mutating calls without X-Reins-Actor (D4)", async () => {
    const { app } = makeApp();
    const res = await app.request(
      "/api/rollouts/00000000-0000-0000-0000-000000000000/approve",
      post(undefined, ADMIN),
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "actor_required" });
  });

  it("GET endpoints work with just the token", async () => {
    const { app } = makeApp();
    const res = await app.request("/api/environments", { headers: ADMIN });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      environments: [
        { name: "Development", key: "dev-env-key" },
        { name: "Production", key: "prod-env-key" },
      ],
    });
  });
});

describe("viewer token (read-only demo access for judges)", () => {
  const VIEWER = { Authorization: "Bearer test-viewer-token" };

  it("whoami reports the role for both tokens", async () => {
    const { app } = makeApp();
    const adminRes = await app.request("/api/whoami", { headers: ADMIN });
    expect(await adminRes.json()).toEqual({ role: "admin" });
    const viewerRes = await app.request("/api/whoami", { headers: VIEWER });
    expect(await viewerRes.json()).toEqual({ role: "viewer" });
  });

  it("viewer may call every GET under /api", async () => {
    const { app } = makeApp();
    for (const path of [
      "/api/environments",
      "/api/configs?env=Development",
      "/api/configs/ai_demo?env=Development",
      "/api/rollouts/00000000-0000-0000-0000-000000000000",
    ]) {
      const res = await app.request(path, { headers: VIEWER });
      expect([200, 404], path).toContain(res.status); // never 401/403 on GET
    }
  });

  it("viewer mutating call → 403 read_only, even with X-Reins-Actor", async () => {
    const { app } = makeApp();
    const res = await app.request(
      "/api/rollouts/00000000-0000-0000-0000-000000000000/approve",
      post(undefined, { ...VIEWER, "X-Reins-Actor": "judge" }),
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "read_only" });

    const create = await app.request(
      "/api/configs/ai_demo/rollouts",
      post({ env: "Development", candidateKey: "candidate" }, { ...VIEWER, "X-Reins-Actor": "judge" }),
    );
    expect(create.status).toBe(403);
    expect(await create.json()).toMatchObject({ error: "read_only" });
  });

  it("unknown tokens still 401 when no viewer token is configured", async () => {
    const { app } = makeApp();
    const res = await app.request("/api/environments", {
      headers: { Authorization: "Bearer not-the-viewer-token" },
    });
    expect(res.status).toBe(401);
  });
});

describe("rollout lifecycle over the API", () => {
  it("create → start → approve → pause → resume → rollback → resolve", async () => {
    const { app, admin, store } = makeApp();

    // Create a draft rollout.
    const created = await app.request(
      "/api/configs/ai_demo/rollouts",
      post({ env: "Development", candidateKey: "candidate" }, { ...ADMIN, ...ACTOR }),
    );
    expect(created.status).toBe(201);
    const { rollout } = (await created.json()) as { rollout: { id: string; state: string } };
    expect(rollout.state).toBe("draft");
    const id = rollout.id;

    // A second rollout on the same feature+env is blocked.
    const dup = await app.request(
      "/api/configs/ai_demo/rollouts",
      post({ env: "Development", candidateKey: "candidate" }, { ...ADMIN, ...ACTOR }),
    );
    expect(dup.status).toBe(409);

    // Start (human) → canary, weight 5 in Flagsmith.
    const started = await app.request(`/api/rollouts/${id}/start`, post(undefined, { ...ADMIN, ...ACTOR }));
    expect(started.status).toBe(200);
    expect(admin.weightCalls).toEqual([{ optionId: 1001, weight: 5 }]);

    // Approve → ramp 25.
    const approved = await app.request(
      `/api/rollouts/${id}/approve`,
      post(undefined, { ...ADMIN, ...ACTOR }),
    );
    expect(approved.status).toBe(200);
    expect((await approved.json()).rollout.state).toBe("ramp");
    expect(admin.weightCalls[1]).toEqual({ optionId: 1001, weight: 25 });

    // Pause / resume.
    expect(
      (await app.request(`/api/rollouts/${id}/pause`, post(undefined, { ...ADMIN, ...ACTOR }))).status,
    ).toBe(200);
    expect((await store.getRollout(id))!.state).toBe("paused");
    expect(
      (await app.request(`/api/rollouts/${id}/resume`, post(undefined, { ...ADMIN, ...ACTOR }))).status,
    ).toBe(200);
    expect((await store.getRollout(id))!.state).toBe("ramp");

    // Manual rollback: weight 0 + unhealthy event.
    const rb = await app.request(`/api/rollouts/${id}/rollback`, post(undefined, { ...ADMIN, ...ACTOR }));
    expect(rb.status).toBe(200);
    expect(admin.weightCalls.at(-1)).toEqual({ optionId: 1001, weight: 0 });
    expect(admin.healthEvents.at(-1)!.status).toBe("unhealthy");

    // Resolve: healthy event, state done.
    const resolve = await app.request(
      `/api/rollouts/${id}/resolve`,
      post(undefined, { ...ADMIN, ...ACTOR }),
    );
    expect(resolve.status).toBe(200);
    expect(admin.healthEvents.at(-1)!.status).toBe("healthy");
    expect((await store.getRollout(id))!.state).toBe("done");

    // The audit trail shows the actor for every human action.
    const auditRes = await app.request(`/api/rollouts/${id}`, { headers: ADMIN });
    const { audit } = (await auditRes.json()) as { audit: { action: string; actor: string }[] };
    const byAction = new Map(audit.map((a) => [a.action, a.actor]));
    expect(byAction.get("create_rollout")).toBe("ada");
    expect(byAction.get("start")).toBe("ada");
    expect(byAction.get("approve")).toBe("ada");
    expect(byAction.get("manual_rollback")).toBe("ada");
    expect(byAction.get("resolve")).toBe("ada");
  });

  it("illegal transitions return 409", async () => {
    const { app } = makeApp();
    const created = await app.request(
      "/api/configs/ai_demo/rollouts",
      post({ env: "Development", candidateKey: "candidate" }, { ...ADMIN, ...ACTOR }),
    );
    const { rollout } = (await created.json()) as { rollout: { id: string } };
    const res = await app.request(
      `/api/rollouts/${rollout.id}/approve`, // draft — cannot approve
      post(undefined, { ...ADMIN, ...ACTOR }),
    );
    expect(res.status).toBe(409);
  });

  it("rejects unknown env, unknown feature and unknown candidate key", async () => {
    const { app } = makeApp();
    const badEnv = await app.request(
      "/api/configs/ai_demo/rollouts",
      post({ env: "Staging", candidateKey: "candidate" }, { ...ADMIN, ...ACTOR }),
    );
    expect(badEnv.status).toBe(400);

    const badFeature = await app.request(
      "/api/configs/ai_missing/rollouts",
      post({ env: "Development", candidateKey: "candidate" }, { ...ADMIN, ...ACTOR }),
    );
    expect(badFeature.status).toBe(404);

    const badKey = await app.request(
      "/api/configs/ai_demo/rollouts",
      post({ env: "Development", candidateKey: "nope" }, { ...ADMIN, ...ACTOR }),
    );
    expect(badKey.status).toBe(400);
  });

  it("finalize promotes the candidate value to control and zeroes its weight", async () => {
    const { app, admin } = makeApp();
    admin.features = [aiFeature()];
    admin.stateRow = featureStateRow();
    const created = await app.request(
      "/api/configs/ai_demo/rollouts",
      post({ env: "Development", candidateKey: "candidate", steps: [100] }, { ...ADMIN, ...ACTOR }),
    );
    const { rollout } = (await created.json()) as { rollout: { id: string } };
    await app.request(`/api/rollouts/${rollout.id}/start`, post(undefined, { ...ADMIN, ...ACTOR }));
    // Single step → straight to full.
    const fin = await app.request(
      `/api/rollouts/${rollout.id}/finalize`,
      post(undefined, { ...ADMIN, ...ACTOR }),
    );
    expect(fin.status).toBe(200);
    const put = admin.putCalls.at(-1)!;
    const promoted = JSON.parse(put.controlValue!) as { variant: string; model: string };
    expect(promoted.variant).toBe("control"); // re-labelled
    expect(promoted.model).toBe("demo/candidate"); // candidate's model
    expect(put.weights!.get(1001)).toBe(0);
    // The control value at finalize time came from the CANDIDATE option, not the old control.
    expect(put.controlValue).not.toBe(CONTROL_VALUE);
  });
});

describe("experiment mode over the API", () => {
  it("creates metric + experiment, starts it, records a full-state rollout", async () => {
    const { app, admin, store } = makeApp();
    const res = await app.request(
      "/api/configs/ai_demo/experiments",
      post({ env: "Development", candidateKey: "candidate", split: 50 }, { ...ADMIN, ...ACTOR }),
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as { rollout: { id: string; state: string; mode: string }; experimentId: number };
    expect(body.rollout.mode).toBe("experiment");
    expect(body.rollout.state).toBe("full"); // fixed split live
    expect(admin.metrics.map((m) => m.name)).toContain("ai_demo__quality");
    expect(admin.startedExperiments).toEqual([body.experimentId]);
    expect(admin.experiments[0]!.status).toBe("running");

    // Env weights untouched.
    expect(admin.weightCalls).toHaveLength(0);

    // Rollback in experiment mode completes with control.
    const rb = await app.request(
      `/api/rollouts/${body.rollout.id}/rollback`,
      post(undefined, { ...ADMIN, ...ACTOR }),
    );
    expect(rb.status).toBe(200);
    expect(admin.completedExperiments).toEqual([
      { id: body.experimentId, decision: "control", variant: undefined },
    ]);
    expect((await store.getRollout(body.rollout.id))!.state).toBe("rolled_back");
  });

  it("experiment rollout includes ALL options (candidate at split, others 0)", async () => {
    const { app, admin } = makeApp();
    // Feature with TWO options: candidate (id 1001) + concise (id 1002).
    admin.features = [
      aiFeature({
        multivariate_options: [
          {
            id: 1001, key: "candidate", string_value: CANDIDATE_VALUE,
            default_percentage_allocation: 0, type: "unicode", feature: 7,
          },
          {
            id: 1002, key: "concise",
            string_value: JSON.stringify({ reins: 1, variant: "concise", model: "demo/concise", prompt: "demo@3" }),
            default_percentage_allocation: 0, type: "unicode", feature: 7,
          },
        ],
      }),
    ];
    const res = await app.request(
      "/api/configs/ai_demo/experiments",
      post({ env: "Development", candidateKey: "concise", split: 50 }, { ...ADMIN, ...ACTOR }),
    );
    expect(res.status).toBe(201);
    const rolloutBody = (admin.experiments[0] as unknown as Record<string, unknown>)[
      "experiment_rollout"
    ] as {
      feature_state_value: { type: string; value: string };
      multivariate_feature_state_values: { multivariate_feature_option: number; percentage_allocation: number }[];
    };
    // Bug 1: every option listed — concise at the split, candidate at 0.
    expect(rolloutBody.multivariate_feature_state_values).toEqual([
      { multivariate_feature_option: 1001, percentage_allocation: 0 },
      { multivariate_feature_option: 1002, percentage_allocation: 50 },
    ]);
    // Bug 2: the control arm gets the REAL env control value, not the string "control".
    expect(rolloutBody.feature_state_value).toEqual({ type: "string", value: CONTROL_VALUE });
    expect(JSON.parse(rolloutBody.feature_state_value.value)).toMatchObject({
      reins: 1,
      variant: "control",
    });
  });

  it("experiment-results proxies results and exposures", async () => {
    const { app } = makeApp();
    const res = await app.request(
      "/api/configs/ai_demo/experiments",
      post({ env: "Development", candidateKey: "candidate", split: 50 }, { ...ADMIN, ...ACTOR }),
    );
    const { rollout, experimentId } = (await res.json()) as {
      rollout: { id: string };
      experimentId: number;
    };
    const results = await app.request(`/api/rollouts/${rollout.id}/experiment-results`, {
      headers: ADMIN,
    });
    expect(results.status).toBe(200);
    const body = (await results.json()) as { experimentId: number; exposures: unknown; results: unknown };
    expect(body.experimentId).toBe(experimentId);
    expect(body.exposures).toEqual({ control: 60, candidate: 40 });
  });
});

describe("configs read endpoints", () => {  it("GET /api/configs lists ai_ features with variants and health", async () => {
    const { app, admin } = makeApp();
    admin.features = [aiFeature({ tags: [1] })]; // unhealthy tag
    const res = await app.request("/api/configs?env=Development", { headers: ADMIN });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      configs: {
        name: string;
        health: string;
        variants: { key: string; weight: number; value: { ok: boolean } }[];
      }[];
    };
    expect(body.configs).toHaveLength(1);
    const cfg = body.configs[0]!;
    expect(cfg.name).toBe("ai_demo");
    expect(cfg.health).toBe("unhealthy");
    expect(cfg.variants.map((v) => v.key)).toEqual(["control", "candidate"]);
    expect(cfg.variants[0]!.weight).toBe(100); // control takes the remainder
    expect(cfg.variants[0]!.value.ok).toBe(true);
  });

  it("GET /api/configs/:feature returns stats, evaluation and audit", async () => {
    const { app } = makeApp();
    const res = await app.request("/api/configs/ai_demo?env=Development&window=30", {
      headers: ADMIN,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      windowMinutes: number;
      variants: { key: string; stats: { runs: number } }[];
      evaluation: unknown;
      rollout: unknown;
    };
    expect(body.windowMinutes).toBe(30);
    expect(body.variants[0]!.stats.runs).toBe(0);
    expect(body.rollout).toBe(null);
  });
});

describe("L3 — cancel a draft rollout", () => {
  it("cancel moves draft → done and unblocks the feature", async () => {
    const { app, store } = makeApp();
    const created = await app.request(
      "/api/configs/ai_demo/rollouts",
      post({ env: "Development", candidateKey: "candidate" }, { ...ADMIN, ...ACTOR }),
    );
    const { rollout } = (await created.json()) as { rollout: { id: string; state: string } };

    const cancelled = await app.request(
      `/api/rollouts/${rollout.id}/cancel`,
      post(undefined, { ...ADMIN, ...ACTOR }),
    );
    expect(cancelled.status).toBe(200);
    expect((await store.getRollout(rollout.id))!.state).toBe("done");

    // The feature is unblocked: a new rollout can be created.
    const again = await app.request(
      "/api/configs/ai_demo/rollouts",
      post({ env: "Development", candidateKey: "candidate" }, { ...ADMIN, ...ACTOR }),
    );
    expect(again.status).toBe(201);
  });

  it("cancel is rejected from non-draft states", async () => {
    const { app } = makeApp();
    const created = await app.request(
      "/api/configs/ai_demo/rollouts",
      post({ env: "Development", candidateKey: "candidate" }, { ...ADMIN, ...ACTOR }),
    );
    const { rollout } = (await created.json()) as { rollout: { id: string } };
    await app.request(`/api/rollouts/${rollout.id}/start`, post(undefined, { ...ADMIN, ...ACTOR }));
    const res = await app.request(
      `/api/rollouts/${rollout.id}/cancel`,
      post(undefined, { ...ADMIN, ...ACTOR }),
    );
    expect(res.status).toBe(409);
  });
});

describe("M1 — experiment creation ordering (crash safety)", () => {
  it("draft persisted before Flagsmith; create failure leaves an errored draft", async () => {
    const { app, admin, store } = makeApp();
    admin.failOnce.add("createExperiment");
    const res = await app.request(
      "/api/configs/ai_demo/experiments",
      post({ env: "Development", candidateKey: "candidate", split: 50 }, { ...ADMIN, ...ACTOR }),
    );
    expect(res.status).toBe(502);

    // The draft rollout exists, is marked errored, and blocks a naive retry (409)…
    const blocking = await store.findBlockingRollout("ai_demo", "Development");
    expect(blocking).not.toBe(null);
    expect(blocking!.state).toBe("draft");
    expect(blocking!.lastError).toContain("experiment creation failed");
    const retry = await app.request(
      "/api/configs/ai_demo/experiments",
      post({ env: "Development", candidateKey: "candidate", split: 50 }, { ...ADMIN, ...ACTOR }),
    );
    expect(retry.status).toBe(409);

    // …until a human cancels it; then creation succeeds.
    await app.request(`/api/rollouts/${blocking!.id}/cancel`, post(undefined, { ...ADMIN, ...ACTOR }));
    const ok = await app.request(
      "/api/configs/ai_demo/experiments",
      post({ env: "Development", candidateKey: "candidate", split: 50 }, { ...ADMIN, ...ACTOR }),
    );
    expect(ok.status).toBe(201);
  });

  it("start failure completes the experiment with control and marks the draft errored", async () => {
    const { app, admin, store } = makeApp();
    admin.failAlways.add("startExperiment");
    const res = await app.request(
      "/api/configs/ai_demo/experiments",
      post({ env: "Development", candidateKey: "candidate", split: 50 }, { ...ADMIN, ...ACTOR }),
    );
    expect(res.status).toBe(502);
    expect(admin.completedExperiments).toEqual([
      { id: 500, decision: "control", variant: undefined },
    ]);
    const blocking = await store.findBlockingRollout("ai_demo", "Development");
    expect(blocking!.experimentId).toBe(500); // recorded as soon as known
    expect(blocking!.lastError).toContain("start failed");
    admin.failAlways.delete("startExperiment");
  });
});

describe("M2 — control-arm labelling", () => {
  it("config detail warns about labels that are neither control nor the candidate", async () => {
    const { app, store } = makeApp();
    const now = new Date().toISOString();
    const mkRun = (variant: string) => ({
      id: crypto.randomUUID(),
      config_key: "demo",
      feature: "ai_demo",
      variant,
      environment: "Development",
      identity_hash: "h",
      session_id: null,
      latency_ms: 100,
      input_tokens: null,
      output_tokens: null,
      cost_usd: null,
      error: false,
      score: 0.9,
      ts: now,
    });
    await store.insertRuns([mkRun("baseline"), mkRun("control")]);
    const res = await app.request("/api/configs/ai_demo?env=Development", { headers: ADMIN });
    const body = (await res.json()) as { warnings: string[] };
    expect(body.warnings).toHaveLength(1);
    expect(body.warnings[0]).toContain('"baseline"');
    expect(body.warnings[0]).toContain("control arm");
  });

  it("statsExcludingVariant aggregates every non-candidate variant (in-memory)", async () => {
    const { store } = makeApp();
    const now = new Date().toISOString();
    const mk = (variant: string, score: number) => ({
      id: crypto.randomUUID(),
      config_key: "demo",
      feature: "ai_demo",
      variant,
      environment: "Development",
      identity_hash: "h",
      session_id: null,
      latency_ms: 100,
      input_tokens: null,
      output_tokens: null,
      cost_usd: null,
      error: false,
      score,
      ts: now,
    });
    await store.insertRuns([mk("control", 0.8), mk("baseline", 1.0), mk("candidate", 0.1)]);
    const controlArm = await store.statsExcludingVariant("ai_demo", "Development", 10, "candidate");
    expect(controlArm.runs).toBe(2);
    expect(controlArm.meanScore).toBeCloseTo(0.9);
  });
});

describe("incident visibility (rolled_back stays on screen until resolved)", () => {
  function seedBreachRuns(store: InstanceType<typeof InMemoryStore>) {
    const now = new Date().toISOString();
    const mk = (variant: string, score: number, i: number) => ({
      id: crypto.randomUUID(),
      config_key: "demo",
      feature: "ai_demo",
      variant,
      environment: "Development",
      identity_hash: `h${i}${variant}`,
      session_id: null,
      latency_ms: 400,
      input_tokens: null,
      output_tokens: null,
      cost_usd: 0.001,
      error: false,
      score,
      ts: now,
    });
    const runs = [];
    for (let i = 0; i < 35; i++) {
      runs.push(mk("control", 0.88, i), mk("candidate", 0.45, i));
    }
    return store.insertRuns(runs);
  }

  it("detail returns the rolled_back rollout, rolloutActive false, breach evaluation + evaluatedAt", async () => {
    const { app, store } = makeApp();
    await seedBreachRuns(store);
    const created = await app.request(
      "/api/configs/ai_demo/rollouts",
      post({ env: "Development", candidateKey: "candidate" }, { ...ADMIN, ...ACTOR }),
    );
    const { rollout } = (await created.json()) as { rollout: { id: string } };
    await app.request(`/api/rollouts/${rollout.id}/start`, post(undefined, { ...ADMIN, ...ACTOR }));
    await app.request(`/api/rollouts/${rollout.id}/rollback`, post(undefined, { ...ADMIN, ...ACTOR }));

    const res = await app.request("/api/configs/ai_demo?env=Development", { headers: ADMIN });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      rollout: { id: string; state: string } | null;
      rolloutActive: boolean;
      evaluation: { verdict: string; evaluatedAt: string; reasons: { rule: string }[] } | null;
    };
    expect(body.rollout?.id).toBe(rollout.id);
    expect(body.rollout?.state).toBe("rolled_back");
    expect(body.rolloutActive).toBe(false);
    expect(body.evaluation?.verdict).toBe("breach");
    expect(body.evaluation?.reasons[0]?.rule).toBe("quality");
    expect(typeof body.evaluation?.evaluatedAt).toBe("string");
  });

  it("list returns the rolled_back rollout with rolloutActive false; canary is active", async () => {
    const { app, store } = makeApp();
    const created = await app.request(
      "/api/configs/ai_demo/rollouts",
      post({ env: "Development", candidateKey: "candidate" }, { ...ADMIN, ...ACTOR }),
    );
    const { rollout } = (await created.json()) as { rollout: { id: string } };

    // Draft: visible but not active.
    let list = (await (
      await app.request("/api/configs?env=Development", { headers: ADMIN })
    ).json()) as { configs: { rollout: { state: string } | null; rolloutActive: boolean }[] };
    expect(list.configs[0]!.rollout?.state).toBe("draft");
    expect(list.configs[0]!.rolloutActive).toBe(false);

    await app.request(`/api/rollouts/${rollout.id}/start`, post(undefined, { ...ADMIN, ...ACTOR }));
    list = (await (
      await app.request("/api/configs?env=Development", { headers: ADMIN })
    ).json()) as { configs: { rollout: { state: string } | null; rolloutActive: boolean }[] };
    expect(list.configs[0]!.rollout?.state).toBe("canary");
    expect(list.configs[0]!.rolloutActive).toBe(true);

    await app.request(`/api/rollouts/${rollout.id}/rollback`, post(undefined, { ...ADMIN, ...ACTOR }));
    void store;
    list = (await (
      await app.request("/api/configs?env=Development", { headers: ADMIN })
    ).json()) as { configs: { rollout: { state: string } | null; rolloutActive: boolean }[] };
    expect(list.configs[0]!.rollout?.state).toBe("rolled_back");
    expect(list.configs[0]!.rolloutActive).toBe(false);
  });

  it("create while rolled_back → 409 resolve_required; after resolve → create OK", async () => {
    const { app } = makeApp();
    const created = await app.request(
      "/api/configs/ai_demo/rollouts",
      post({ env: "Development", candidateKey: "candidate" }, { ...ADMIN, ...ACTOR }),
    );
    const { rollout } = (await created.json()) as { rollout: { id: string } };
    await app.request(`/api/rollouts/${rollout.id}/start`, post(undefined, { ...ADMIN, ...ACTOR }));
    await app.request(`/api/rollouts/${rollout.id}/rollback`, post(undefined, { ...ADMIN, ...ACTOR }));

    const blocked = await app.request(
      "/api/configs/ai_demo/rollouts",
      post({ env: "Development", candidateKey: "candidate" }, { ...ADMIN, ...ACTOR }),
    );
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toMatchObject({ error: "resolve_required", rolloutId: rollout.id });

    const blockedExp = await app.request(
      "/api/configs/ai_demo/experiments",
      post({ env: "Development", candidateKey: "candidate", split: 50 }, { ...ADMIN, ...ACTOR }),
    );
    expect(blockedExp.status).toBe(409);
    expect(await blockedExp.json()).toMatchObject({ error: "resolve_required" });

    await app.request(`/api/rollouts/${rollout.id}/resolve`, post(undefined, { ...ADMIN, ...ACTOR }));
    const ok = await app.request(
      "/api/configs/ai_demo/rollouts",
      post({ env: "Development", candidateKey: "candidate" }, { ...ADMIN, ...ACTOR }),
    );
    expect(ok.status).toBe(201);
  });

  it("done rollouts are NOT returned (resolve closes the incident)", async () => {
    const { app } = makeApp();
    const created = await app.request(
      "/api/configs/ai_demo/rollouts",
      post({ env: "Development", candidateKey: "candidate" }, { ...ADMIN, ...ACTOR }),
    );
    const { rollout } = (await created.json()) as { rollout: { id: string } };
    await app.request(`/api/rollouts/${rollout.id}/start`, post(undefined, { ...ADMIN, ...ACTOR }));
    await app.request(`/api/rollouts/${rollout.id}/rollback`, post(undefined, { ...ADMIN, ...ACTOR }));
    await app.request(`/api/rollouts/${rollout.id}/resolve`, post(undefined, { ...ADMIN, ...ACTOR }));

    const detail = (await (
      await app.request("/api/configs/ai_demo?env=Development", { headers: ADMIN })
    ).json()) as { rollout: unknown; rolloutActive: boolean; evaluation: unknown };
    expect(detail.rollout).toBe(null);
    expect(detail.rolloutActive).toBe(false);
    expect(detail.evaluation).toBe(null);

    const list = (await (
      await app.request("/api/configs?env=Development", { headers: ADMIN })
    ).json()) as { configs: { rollout: unknown }[] };
    expect(list.configs[0]!.rollout).toBe(null);
  });
});
