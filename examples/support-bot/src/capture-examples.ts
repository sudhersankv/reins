/**
 * Captures 3 real Q&A pairs (control vs candidate) for docs/assets/live-examples.md —
 * the human-readable proof that the lean candidate quietly regresses on a fictional
 * product it knows nothing about. Same prompts/models/judge as the live demo run.
 *
 * Run: LLM_MODE=live JUDGE_MODEL=gpt-5-4-mini node --env-file-if-exists=../../.env.local --import tsx src/capture-examples.ts
 */
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { gitPrompts, renderPrompt } from "reins";
import { PRODUCT, paths } from "./env.js";
import { formatContext, loadFaq, retrieve } from "./kb.js";
import { createLlm } from "./llm.js";
import { judgeLiveDetailed, keyFactCoverage } from "./judge.js";
import { liveLlmStats } from "./llm.js";

const CONTROL_MODEL = "claude-sonnet-5-5";
const CANDIDATE_MODEL = "claude-haiku-4-5";
const JUDGE_MODEL = process.env.JUDGE_MODEL ?? "gpt-5-4-mini";

const QUESTIONS = [
  "How much does the Pro plan cost?",
  "What uptime SLA does Acme Cloud offer?",
  "How do backups work?",
];

interface Example {
  question: string;
  controlAnswer: string;
  controlScore: number | null;
  controlReason: string;
  candidateAnswer: string;
  candidateScore: number | null;
  candidateReason: string;
}

async function main(): Promise<void> {
  const faq = await loadFaq();
  const prompts = gitPrompts({ dir: paths.prompts });
  const llm = createLlm();

  const examples: Example[] = [];
  for (const question of QUESTIONS) {
    const hits = retrieve(question, faq, 3);
    const context = formatContext(hits);
    const reference = hits[0]?.entry.answer ?? "";
    const keyFacts = hits[0]?.entry.keyFacts ?? [];

    const answers: Record<string, string> = {};
    for (const [arm, model, ref] of [
      ["control", CONTROL_MODEL, "support_bot@1"],
      ["candidate", CANDIDATE_MODEL, "support_bot@2"],
    ] as const) {
      const prompt = await prompts.get(ref);
      const rendered = renderPrompt(prompt.text, { product: PRODUCT, context, question });
      const res = await llm.chat({ model, messages: [{ role: "user", content: rendered }], temperature: arm === "control" ? 0.2 : 0.5, maxTokens: arm === "control" ? 500 : 120 });
      answers[arm] = res.text.trim();
    }

    const controlJudge = await judgeLiveDetailed(llm, JUDGE_MODEL, {
      question,
      answer: answers.control as string,
      reference,
      keyFacts,
    });
    const candidateJudge = await judgeLiveDetailed(llm, JUDGE_MODEL, {
      question,
      answer: answers.candidate as string,
      reference,
      keyFacts,
    });

    examples.push({
      question,
      controlAnswer: answers.control as string,
      controlScore: controlJudge?.score ?? null,
      controlReason: controlJudge?.reason ?? "(judge failed)",
      candidateAnswer: answers.candidate as string,
      candidateScore: candidateJudge?.score ?? null,
      candidateReason: candidateJudge?.reason ?? "(judge failed)",
    });
    console.log(
      `captured: ${question}  control=${controlJudge?.score} candidate=${candidateJudge?.score}`,
    );
  }

  const lines = [
    "# Live examples — real LLM answers behind `ai_live_demo` (WS12b)",
    "",
    "Same code path as the demo: KB retrieval → prompt render → real model → judge",
    "(`gpt-5-4-mini`, temperature 0, key-fact rubric; key-fact coverage shown for reference).",
    "",
  ];
  for (const ex of examples) {
    const hits = retrieve(ex.question, await loadFaq(), 1);
    const facts = hits[0]?.entry.keyFacts ?? [];
    lines.push(
      `## Q: ${ex.question}`,
      "",
      `**control** (claude-sonnet-5-5, support_bot@1, grounded):`,
      "",
      `> ${ex.controlAnswer.replace(/\n/g, "\n> ")}`,
      "",
      `judge: **${ex.controlScore}** — ${ex.controlReason} · key-fact coverage ${keyFactCoverage(ex.controlAnswer, facts).toFixed(2)}`,
      "",
      `**candidate** (claude-haiku-4-5, support_bot@2, "from memory"):`,
      "",
      `> ${ex.candidateAnswer.replace(/\n/g, "\n> ")}`,
      "",
      `judge: **${ex.candidateScore}** — ${ex.candidateReason} · key-fact coverage ${keyFactCoverage(ex.candidateAnswer, facts).toFixed(2)}`,
      "",
    );
  }
  lines.push(
    "---",
    `gateway attempts: ${liveLlmStats.attempts}, retries: ${liveLlmStats.retries} (Retry-After hits: ${liveLlmStats.retryAfterHits}), exhausted: ${liveLlmStats.exhausted}`,
  );

  const out = path.resolve(paths.root, "..", "..", "docs", "assets", "live-examples.md");
  await writeFile(out, lines.join("\n"));
  console.log(`saved ${out}`);
}

await main();
