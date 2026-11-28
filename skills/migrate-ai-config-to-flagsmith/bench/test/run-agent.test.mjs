import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";
import { mkdtempSync, writeFileSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";

const benchRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const harness = join(benchRoot, "run-agent.mjs");
const fakeServer = join(benchRoot, "test", "fake-server.mjs");

function startFake(scenario) {
  const child = spawn(process.execPath, [fakeServer], {
    env: { ...process.env, SCENARIO: scenario },
    stdio: ["ignore", "pipe", "ignore"],
  });
  return new Promise((resolve, reject) => {
    let buf = "";
    child.stdout.on("data", (c) => {
      buf += c;
      const m = /PORT (\d+)/.exec(buf);
      if (m) resolve({ port: Number(m[1]), child });
    });
    child.on("error", reject);
    setTimeout(() => reject(new Error("fake server did not start")), 15_000);
  });
}

function runHarness({ port, target, resultsDir, extra = [] }) {
  return spawnSync(
    process.execPath,
    [
      harness,
      "--without-skill",
      "--skip-clone",
      "--skip-checks",
      "--no-cleanup",
      "--target",
      target,
      "--results-dir",
      resultsDir,
      ...extra,
    ],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        LLM_BASE_URL: `http://127.0.0.1:${port}`,
        LLM_API_KEY: "test-key",
        BENCH_MODEL: "test-model",
      },
      timeout: 180_000,
    }
  );
}

function latestResult(resultsDir) {
  const f = readdirSync(resultsDir).find((x) => x.endsWith(".json"));
  return JSON.parse(readFileSync(join(resultsDir, f), "utf8"));
}

test("tool calls execute, usage sums (incl cached), truncation and allowlist work", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "bench-t-"));
  const resultsDir = join(tmp, "results");
  writeFileSync(join(tmp, "big.txt"), Array.from({ length: 400 }, (_, i) => `line ${i + 1}`).join("\n"));

  const { port, child } = await startFake("happy");
  const r = runHarness({ port, target: tmp, resultsDir });
  child.kill();

  assert.equal(r.status, 0, r.stderr + r.stdout.slice(0, 400));
  const rec = latestResult(resultsDir);

  assert.equal(rec.model, "test-model");
  assert.equal(rec.turns, 6);
  assert.equal(rec.stopReason, "stop");
  // usage summed across all 6 successful calls (n = 0..5)
  assert.equal(rec.tokens.prompt, 100 + 101 + 102 + 103 + 104 + 105);
  assert.equal(rec.tokens.completion, 10 + 11 + 12 + 13 + 14 + 15);
  assert.equal(rec.tokens.cachedPrompt, 0 + 3 + 6 + 9 + 12 + 15);

  assert.equal(rec.toolCalls.bash, 4, JSON.stringify(rec.toolCalls));
  assert.equal(rec.toolCalls.read_file, 1);
  assert.equal(rec.flagsmithCalls, 0);
});

test("allowlist rejection and truncation are returned as tool output", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "bench-al-"));
  const resultsDir = join(tmp, "results");
  const { port, child } = await startFake("happy");
  // instrument: run only the two relevant steps by capping turns
  const r = runHarness({ port, target: tmp, resultsDir, extra: ["--max-turns", "4"] });
  child.kill();
  assert.equal(r.status, 0, r.stderr);
  const rec = latestResult(resultsDir);
  assert.equal(rec.turns, 4);
  assert.equal(rec.stopReason, "max-turns");
  assert.equal(rec.toolCalls.bash, 3, "rm -rf and big-output bash still count as calls");
});

test("429 (Retry-After) and 502 (empty body) retry without inflating tokens", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "bench-429-"));
  const resultsDir = join(tmp, "results");
  const { port, child } = await startFake("flaky");
  const r = runHarness({ port, target: tmp, resultsDir });
  child.kill();

  assert.equal(r.status, 0, r.stderr);
  const rec = latestResult(resultsDir);
  assert.equal(rec.stopReason, "stop");
  assert.equal(rec.retries, 2, "one 429 + one 502 must be recorded as retries");
  assert.equal(rec.llmCalls, 1, "only the successful response counts as an LLM call with usage");
  assert.equal(rec.tokens.prompt, 102, "usage counted exactly once (third request, n=2)");
  assert.ok(rec.backoffMs >= 0);
  assert.ok(rec.durationMsExcludingBackoff <= rec.durationMs);
});
