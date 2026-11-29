import { describe, expect, it } from "vitest";
import { createMockApi } from "../mock";
import { headline, listSentence, readingFor } from "../lib/story";

describe("story — the plain-language headline", () => {
  it("live demo: rolled back at 20% on quality, with the trade-off", async () => {
    const api = createMockApi();
    const d = await api.getConfig("ai_live_demo", "Development");
    const reading = readingFor(d);
    expect(reading.source).toBe("breach");
    const h = headline(d, reading);
    expect(h.title).toBe("Reins rolled back claude-haiku-4-5 at 20% because answer quality fell to 0.14 (control 1.00).");
    expect(h.support).toContain("10× cheaper");
    expect(h.support).toContain("1.5× faster");
    expect(h.tone).toBe("coral");
  });

  it("scripted canary: collecting evidence first", async () => {
    const api = createMockApi();
    const d = await api.getConfig("ai_guard_demo", "Development");
    const h = headline(d, readingFor(d));
    expect(h.title).toContain("serves 5% of traffic");
    expect(h.state).toBe("Canary");
  });

  it("no rollout: control serves 100%", async () => {
    const api = createMockApi();
    const d = await api.getConfig("ai_support_bot", "Development");
    const h = headline(d, readingFor(d));
    expect(h.title).toContain("No rollout is running");
    expect(h.support).toContain("2 candidate variants");
  });

  it("list sentence quotes the guard's reason when known", async () => {
    const api = createMockApi();
    const list = await api.listConfigs("Development");
    const live = list.configs.find((c) => c.name === "ai_live_demo")!;
    const d = await api.getConfig("ai_live_demo", "Development");
    const reason = readingFor(d).evaluation!.reasons[0]!;
    expect(listSentence(live, reason).text).toBe("Rolled back at 20%: answer quality 0.14 vs 1.00");
    expect(listSentence(live).text).toBe("Rolled back at 20%. Incident open.");
  });

  it("list sentence for a running canary quotes quality so far", async () => {
    const api = createMockApi();
    const list = await api.listConfigs("Development");
    const guard = list.configs.find((c) => c.name === "ai_guard_demo")!;
    expect(listSentence(guard, null, { candidate: 0.88, control: 0.91 }).text).toBe(
      "Canary at 5%: quality 0.88 vs 0.91 so far",
    );
  });
});
