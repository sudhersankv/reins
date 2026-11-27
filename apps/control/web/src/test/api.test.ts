import { describe, expect, it } from "vitest";
import { ApiError, createApi } from "../api";

interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

function recordingFetch(response: { status?: number; body?: unknown } = {}) {
  const calls: RecordedCall[] = [];
  const fetchImpl = async (input: string, init?: RequestInit): Promise<Response> => {
    calls.push({
      url: input,
      method: init?.method ?? "GET",
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: typeof init?.body === "string" ? init.body : undefined,
    });
    const status = response.status ?? 200;
    const body = JSON.stringify(response.body ?? {});
    return new Response(body, { status, headers: { "Content-Type": "application/json" } });
  };
  return { calls, fetchImpl };
}

const creds = { baseUrl: "https://control.example/", token: "tok-123", actor: "sudhi" };

describe("api client auth (docs/control-api.md)", () => {
  it("sends Bearer token on GET calls and no actor header", async () => {
    const { calls, fetchImpl } = recordingFetch({ body: { environments: [] } });
    const api = createApi(creds, fetchImpl);
    await api.listEnvironments();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://control.example/api/environments");
    expect(calls[0]!.headers["Authorization"]).toBe("Bearer tok-123");
    expect(calls[0]!.headers["X-Reins-Actor"]).toBeUndefined();
  });

  it("sends Bearer AND X-Reins-Actor on mutating calls (D4)", async () => {
    const { calls, fetchImpl } = recordingFetch({ body: { rollout: {} } });
    const api = createApi(creds, fetchImpl);
    await api.rolloutAction("r-1", "approve");
    expect(calls[0]!.method).toBe("POST");
    expect(calls[0]!.url).toBe("https://control.example/api/rollouts/r-1/approve");
    expect(calls[0]!.headers["Authorization"]).toBe("Bearer tok-123");
    expect(calls[0]!.headers["X-Reins-Actor"]).toBe("sudhi");
  });

  it("attaches the actor on rollout creation and serializes the body", async () => {
    const { calls, fetchImpl } = recordingFetch({ status: 201, body: { rollout: {} } });
    const api = createApi(creds, fetchImpl);
    await api.createRollout("ai_guard_demo", {
      env: "Development",
      candidateKey: "candidate",
      steps: [5, 25, 50, 100],
    });
    expect(calls[0]!.headers["X-Reins-Actor"]).toBe("sudhi");
    expect(JSON.parse(calls[0]!.body!)).toMatchObject({
      env: "Development",
      candidateKey: "candidate",
      steps: [5, 25, 50, 100],
    });
  });

  it("encodes query params", async () => {
    const { calls, fetchImpl } = recordingFetch({ body: {} });
    const api = createApi(creds, fetchImpl);
    await api.getConfig("ai_support bot", "Development", 120);
    expect(calls[0]!.url).toBe(
      "https://control.example/api/configs/ai_support%20bot?env=Development&window=120",
    );
  });

  it("surfaces the server error code and message", async () => {
    const { fetchImpl } = recordingFetch({
      status: 409,
      body: { error: "illegal_transition", message: 'cannot approve from state "draft"' },
    });
    const api = createApi(creds, fetchImpl);
    const err = await api.rolloutAction("r-1", "approve").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(409);
    expect((err as ApiError).code).toBe("illegal_transition");
    expect((err as ApiError).message).toBe('cannot approve from state "draft"');
  });
});
