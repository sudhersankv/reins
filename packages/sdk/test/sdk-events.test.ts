import { describe, expect, it } from "vitest";
import {
  createReins,
  deriveEventsUrl,
  gitPrompts,
  resolveEventsUrl,
} from "../src/index.js";
import type { WireEvent } from "../src/index.js";
import {
  DEFAULTS,
  FIXTURE_PROMPTS,
  createLogger,
  flagValue,
  recordingFetch,
  type RecordedCall,
} from "./helpers.js";

const API = "https://fs.test/api/v1/";
const EVENTS = "https://fs.test/api/";

/** The multivariate option key Flagsmith reports, distinct from the variant label in the value. */
const MV_KEY = "mv-option-key";

function identitiesResponse() {
  return {
    flags: [
      {
        feature: { id: 11, name: "ai_support_bot", type: "MULTIVARIATE" },
        enabled: true,
        feature_state_value: flagValue(),
        variant: MV_KEY,
        reason: "SPLIT; weight=100",
        metadata: { experiment: { id: 7, name: "exp1", in_experiment: true } },
      },
    ],
  };
}

function makeFetch() {
  const eventsCalls: RecordedCall[] = [];
  const { calls, fetch } = recordingFetch((call) => {
    if (call.url === `${API}identities/`) {
      return { status: 200, body: identitiesResponse() };
    }
    if (call.url === `${EVENTS}v1/events`) {
      eventsCalls.push(call);
      return { status: 200, body: {} };
    }
    return { status: 404, body: { detail: "not found: " + call.url } };
  });
  return { fetch, calls, eventsCalls };
}

function wireEvents(calls: RecordedCall[]): WireEvent[] {
  return calls.flatMap((c) => (c.body as { events: WireEvent[] }).events);
}

describe("deriveEventsUrl", () => {
  it("strips a trailing v1/ from the API URL (flagsmith-nodejs-client#332 workaround)", () => {
    expect(deriveEventsUrl("https://host/api/v1/")).toBe("https://host/api/");
    expect(deriveEventsUrl("https://host/api/v1")).toBe("https://host/api/");
    expect(deriveEventsUrl("https://host/api/")).toBe("https://host/api/");
    expect(deriveEventsUrl("https://edge.api.flagsmith.com/api/v1/")).toBe(
      "https://edge.api.flagsmith.com/api/",
    );
  });
});

describe("resolveEventsUrl", () => {
  it("defaults to the official cloud events API when apiUrl is unset or Flagsmith Cloud", () => {
    expect(resolveEventsUrl(undefined, undefined)).toBe("https://events.api.flagsmith.com/");
    expect(resolveEventsUrl("https://edge.api.flagsmith.com/api/v1/", undefined)).toBe(
      "https://events.api.flagsmith.com/",
    );
    expect(resolveEventsUrl("https://edge.api.flagsmith.com/api/v1", undefined)).toBe(
      "https://events.api.flagsmith.com/",
    );
  });

  it("derives the warehouse URL for self-hosted apiUrl and honours an explicit eventsUrl", () => {
    expect(resolveEventsUrl("https://fs.test/api/v1/", undefined)).toBe("https://fs.test/api/");
    expect(resolveEventsUrl("https://fs.test/api/v1/", "https://events.example/")).toBe(
      "https://events.example/",
    );
  });
});

describe.each(["sdk", "http"] as const)("events mode '%s' with the real @flagsmith/nodejs", (mode) => {
  it("evaluates flags and sends exposures + metrics to the self-hosted events URL", async () => {
    const { fetch, eventsCalls } = makeFetch();
    const { logger, messages } = createLogger();
    const reins = createReins({
      flagsmith: {
        environmentKey: "ser.test-key",
        apiUrl: API,
        eventsUrl: EVENTS,
        fetch,
      },
      events: mode,
      prompts: gitPrompts({ dir: FIXTURE_PROMPTS }),
      defaults: { ...DEFAULTS },
      logger,
    });

    const cfg = await reins.get("support_bot", { identity: "user_42", traits: { plan: "pro" } });
    expect(cfg.source).toBe("flagsmith");
    expect(cfg.variant).toBe("candidate"); // from the flag value
    expect(cfg.inExperiment).toBe(true);

    await cfg.startRun().end({ inputTokens: 10, outputTokens: 5, costUsd: 0.001, score: 0.9 });
    await reins.feedback(cfg, "thumbs_up", 1);
    await reins.flush();
    await reins.close();

    // The #332 regression check: nothing may leave for Flagsmith Cloud.
    expect(eventsCalls.length).toBeGreaterThanOrEqual(1);
    for (const call of eventsCalls) {
      expect(call.url).toBe("https://fs.test/api/v1/events");
      expect(call.url).not.toContain("flagsmith.com");
      expect(call.headers["x-environment-key"]).toBe("ser.test-key");
    }

    const events = wireEvents(eventsCalls);

    const exposure = events.find((e) => e.event === "$flag_exposure");
    expect(exposure).toBeDefined();
    expect(exposure!.feature_name).toBe("ai_support_bot");
    expect(exposure!.identifier).toBe("user_42");
    expect(exposure!.value).toBe(MV_KEY); // exposures are attributed by option key
    expect(exposure!.metadata.experiment_id).toBe(7);

    const names = events.map((e) => e.event);
    expect(names).toContain("ai_support_bot__latency_ms");
    expect(names).toContain("ai_support_bot__quality");
    expect(names).toContain("ai_support_bot__cost_usd");
    expect(names).toContain("ai_support_bot__thumbs_up");
    expect(names).not.toContain("ai_support_bot__error"); // error was not set

    const quality = events.find((e) => e.event === "ai_support_bot__quality");
    expect(quality!.value).toBe("0.9"); // stringified on the wire

    expect(messages.error).toHaveLength(0);
  }, 15_000);
});

describe("FlagsmithFlagSource with the real SDK", () => {
  it("falls back to defaults when the feature does not exist", async () => {
    const { fetch } = recordingFetch((call) => {
      if (call.url === `${API}identities/`) {
        return { status: 200, body: { flags: [] } };
      }
      return { status: 200, body: {} };
    });
    const reins = createReins({
      flagsmith: { environmentKey: "ser.test-key", apiUrl: API, eventsUrl: EVENTS, fetch },
      events: "http",
      prompts: gitPrompts({ dir: FIXTURE_PROMPTS }),
      defaults: { ...DEFAULTS },
      logger: createLogger().logger,
    });

    const cfg = await reins.get("support_bot", { identity: "user_42" });
    expect(cfg.source).toBe("default");
    expect(cfg.variant).toBe("baseline");
    await reins.close();
  });

  it("falls back to defaults when Flagsmith is unreachable", async () => {
    const { fetch } = recordingFetch(() => {
      throw new TypeError("fetch failed");
    });
    const { logger, messages } = createLogger();
    const reins = createReins({
      flagsmith: { environmentKey: "ser.test-key", apiUrl: API, eventsUrl: EVENTS, fetch },
      events: "http",
      prompts: gitPrompts({ dir: FIXTURE_PROMPTS }),
      defaults: { ...DEFAULTS },
      logger,
    });

    const cfg = await reins.get("support_bot", { identity: "user_42" });
    expect(cfg.source).toBe("default");
    expect(messages.warn.some((m) => m.includes("Flagsmith evaluation failed"))).toBe(true);
    await reins.close();
  });
});
