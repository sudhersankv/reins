import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC_DIR = fileURLToPath(new URL("../src/", import.meta.url));

function* sourceFiles(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      yield* sourceFiles(p);
    } else {
      yield p;
    }
  }
}

describe("source hygiene", () => {
  it("no source file contains control bytes < 0x09 (keeps git/rg treating them as text)", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(SRC_DIR)) {
      const bytes = readFileSync(file);
      for (let i = 0; i < bytes.length; i++) {
        if (bytes[i]! < 0x09) {
          offenders.push(`${file}: byte 0x${bytes[i]!.toString(16)} at offset ${i}`);
          break;
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
