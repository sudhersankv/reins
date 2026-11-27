/** Shared .env.local loader for scripts (never prints values). */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export async function loadRepoEnv(): Promise<Map<string, string>> {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const text = await readFile(path.join(root, ".env.local"), "utf8");
  const out = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) {
      continue;
    }
    const eq = trimmed.indexOf("=");
    if (eq <= 0) {
      continue;
    }
    out.set(trimmed.slice(0, eq).trim(), trimmed.slice(eq + 1).trim());
  }
  return out;
}

export function need(env: Map<string, string>, name: string): string {
  const value = env.get(name);
  if (!value) {
    throw new Error(`missing ${name} in .env.local`);
  }
  return value;
}
