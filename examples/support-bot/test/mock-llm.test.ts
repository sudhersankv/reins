import { describe, expect, it } from "vitest";
import { createMockLlm, garbleFact } from "../src/mock-llm.js";
import { formatContext, loadFaq, retrieve } from "../src/kb.js";
import { keyFactCoverage } from "../src/judge.js";
import type { LlmRequest } from "../src/llm-core.js";

const OPTS = { seed: 42, sleepScale: 0 } as const;

function requestFor(prompt: string, model = "acme/cloud-small"): LlmRequest {
  return { model, messages: [{ role: "user", content: prompt }] };
}

describe("mock LLM", () => {
  it("is deterministic: same seed + same request gives identical output", async () => {
    const a = createMockLlm(OPTS);
    const b = createMockLlm(OPTS);
    const req = requestFor("You are the Acme Cloud support bot.\n\nCustomer question: How do backups work?");
    const first = await a.chat(req);
    const second = await b.chat(req);
    expect(second).toEqual(first);
    expect(first.text.length).toBeGreaterThan(0);
  });

  it("garbleFact produces natural-looking wrong facts, never with leading zeros", async () => {
    expect(garbleFact("99.95% monthly uptime")).toBe("99.5% monthly uptime");
    expect(garbleFact("30 days on Pro")).toBe("7 days on Pro");
    expect(garbleFact("$24 per seat per month")).toBe("$12 per seat per month");

    // Property: across every key fact in the FAQ, the garbled version differs from
    // the original and never produces a number with a "00" prefix (review item 9).
    const faq = await loadFaq();
    for (const entry of faq) {
      for (const fact of entry.keyFacts) {
        const garbled = garbleFact(fact);
        expect(garbled).not.toBe(fact);
        for (const token of garbled.match(/\d[\d,]*(?:\.\d+)?/g) ?? []) {
          expect(token.startsWith("00")).toBe(false);
        }
      }
    }
  });

  it("grounded mode (prompt v1 + context) returns the reference facts, score 1.0", async () => {
    const faq = await loadFaq();
    const entry = faq.find((e) => e.id === "uptime-sla");
    expect(entry).toBeDefined();
    if (!entry) return;

    const context = formatContext([{ entry, score: 5 }]);
    const prompt =
      `You are the Acme Cloud support assistant.\n\n${context}\n\nCustomer question: ${entry.question}`;
    const res = await createMockLlm(OPTS).chat(requestFor(prompt, "acme/cloud-large"));

    expect(res.debug?.mode).toBe("grounded");
    expect(res.debug?.degraded).toBe(false);
    expect(keyFactCoverage(res.text, entry.keyFacts)).toBe(1);
  });

  it("memory mode (prompt v2, no context) never throws and degrades ~45% of answers", async () => {
    const faq = await loadFaq();
    const llm = createMockLlm({ ...OPTS, degradeRate: 0.45 });

    // 26 entries × 16 phrasings = 416 distinct prompts.
    let degraded = 0;
    let total = 0;
    let scoreSum = 0;
    for (const entry of faq) {
      for (let i = 0; i < 16; i++) {
        const prompt =
          `You are the Acme Cloud support bot. Answer from memory.\n\n` +
          `Customer question: ${entry.question}${i > 0 ? ` (${i})` : ""}`;
        const res = await llm.chat(requestFor(prompt));
        total += 1;
        expect(res.text.length).toBeGreaterThan(0); // never errors, always answers
        expect(res.debug?.mode).toBe("memory");
        if (res.debug?.degraded) degraded += 1;
        scoreSum += keyFactCoverage(res.text, entry.keyFacts);
      }
    }
    const rate = degraded / total;
    expect(rate).toBeGreaterThan(0.35);
    expect(rate).toBeLessThan(0.55);
    // Quality is clearly degraded vs the grounded control (~1.0).
    expect(scoreSum / total).toBeLessThan(0.5);
  });

  it("concise grounded mode (prompt v3) keeps key facts with fewer output tokens", async () => {
    const faq = await loadFaq();
    const llm = createMockLlm(OPTS);
    let conciseScoreSum = 0;
    let conciseOut = 0;
    let fullOut = 0;
    for (const entry of faq) {
      const context = formatContext([{ entry, score: 5 }]);
      const q = `Customer question: ${entry.question}`;
      const full = await llm.chat(
        requestFor(`You are the Acme Cloud support assistant.\n\n${context}\n\n${q}`, "acme/cloud-large"),
      );
      const concise = await llm.chat(
        requestFor(
          `You are the Acme Cloud support assistant. Answer concisely in at most 3 sentences.\n\n${context}\n\n${q}`,
          "acme/cloud-large",
        ),
      );
      expect(concise.debug?.mode).toBe("grounded");
      conciseScoreSum += keyFactCoverage(concise.text, entry.keyFacts);
      conciseOut += concise.outputTokens;
      fullOut += full.outputTokens;
    }
    // Quality ≈ control (full mode scores exactly 1), slightly lower is fine.
    expect(conciseScoreSum / faq.length).toBeGreaterThan(0.9);
    // …while using meaningfully fewer output tokens.
    expect(conciseOut).toBeLessThan(fullOut * 0.9);
  });

  it("models the price gap: small model costs ~20x less per run", async () => {
    const prompt = "You are the Acme Cloud support bot.\n\nCustomer question: What does the Free tier include?";
    const llm = createMockLlm(OPTS);
    const small = await llm.chat(requestFor(prompt, "acme/cloud-small"));
    const large = await llm.chat(requestFor(prompt, "acme/cloud-large"));
    expect(small.costUsd).toBeDefined();
    expect(large.costUsd).toBeDefined();
    expect((large.costUsd ?? 0) / (small.costUsd ?? 1)).toBeGreaterThan(10);
  });

  it("retrieval finds the right entry for a paraphrased question", async () => {
    const faq = await loadFaq();
    const hits = retrieve("hey, what are the API rate limits per minute?", faq, 3);
    expect(hits[0]?.entry.id).toBe("rate-limits");
  });
});
