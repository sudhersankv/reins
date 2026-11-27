/**
 * The Acme Cloud knowledge base: ~25 FAQ entries with reference answers and key facts.
 * Retrieval is deliberately simple keyword scoring — good enough for a demo, easy to explain.
 */
import { readFile } from "node:fs/promises";
import { paths } from "./env.js";

export interface FaqEntry {
  id: string;
  question: string;
  answer: string;
  /** Verbatim substrings of `answer` that a correct response must contain. */
  keyFacts: string[];
  keywords: string[];
}

/** Header the bot uses to wrap retrieved entries. The mock LLM keys "grounded" mode off it. */
export const CONTEXT_HEADER = "## Knowledge base";

const STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "with", "is", "are",
  "does", "do", "i", "you", "we", "my", "your", "our", "me", "can", "how", "what",
  "which", "much", "many", "there", "any", "it", "this", "that", "acme", "cloud",
]);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((tok) => tok.length >= 3 && !STOPWORDS.has(tok));
}

const cache = new Map<string, Promise<FaqEntry[]>>();

/** Load (and cache, keyed by file path) the FAQ entries from data/faq.json. */
export function loadFaq(file: string = paths.faq): Promise<FaqEntry[]> {
  const hit = cache.get(file);
  if (hit) return hit;
  const pending = readFile(file, "utf8").then((raw) => {
      const data = JSON.parse(raw) as Array<Record<string, unknown>>;
      return data.map((entry, index) => {
        const e = entry as Partial<FaqEntry>;
        if (
          typeof e.id !== "string" ||
          typeof e.question !== "string" ||
          typeof e.answer !== "string" ||
          !Array.isArray(e.keyFacts) ||
          typeof e.keywords !== "string"
        ) {
          throw new Error(
            `data/faq.json entry #${index} is missing id/question/answer/keyFacts(string[])/keywords(string)`,
          );
        }
        return {
          id: e.id,
          question: e.question,
          answer: e.answer,
          keyFacts: e.keyFacts as string[],
          keywords: [...tokenize(e.keywords), ...tokenize(e.question)],
        };
      });
    });
  cache.set(file, pending);
  // Do not cache failures forever.
  pending.catch(() => cache.delete(file));
  return pending;
}

export interface RetrievedEntry {
  entry: FaqEntry;
  score: number;
}

/**
 * Score entries by overlapping content tokens between the customer question and each
 * entry's question + keywords. Returns the top-k, best first (ties keep file order).
 */
export function retrieve(question: string, entries: FaqEntry[], k = 3): RetrievedEntry[] {
  const qTokens = new Set(tokenize(question));
  const scored = entries.map((entry) => {
    let score = 0;
    for (const kw of entry.keywords) {
      if (qTokens.has(kw)) score += 1;
    }
    return { entry, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, k);
}

/** Format retrieved entries as the `{{context}}` block both prompt versions can consume. */
export function formatContext(hits: RetrievedEntry[]): string {
  const blocks = hits.map(({ entry }) => `### ${entry.question}\n${entry.answer}`);
  return `${CONTEXT_HEADER}\n\n${blocks.join("\n\n")}`;
}

/** Parse entries back out of a rendered context block (used by the mock LLM). */
export function parseContext(contextBlock: string): Array<{ question: string; answer: string }> {
  if (!contextBlock.includes(CONTEXT_HEADER)) return [];
  const parts = contextBlock.split(/\n### /).slice(1);
  const out: Array<{ question: string; answer: string }> = [];
  for (const part of parts) {
    const nl = part.indexOf("\n");
    if (nl === -1) continue;
    out.push({ question: part.slice(0, nl).trim(), answer: part.slice(nl + 1).trim() });
  }
  return out;
}
