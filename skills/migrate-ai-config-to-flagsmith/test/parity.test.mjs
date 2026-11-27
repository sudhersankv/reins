import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

const skillRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const parity = join(skillRoot, "scripts", "parity.mjs");

const PLAN = {
  configs: [
    {
      key: "triage",
      feature: "ai_triage",
      file: "src/triage.ts",
      line: 12,
      model: "gpt-4o-mini",
      params: { temperature: 0.2, max_tokens: 64 },
      prompt: { ref: "triage@1", chars: 250, sha256_8: "deadbeef" },
    },
    {
      key: "answer",
      feature: "ai_answer",
      file: "src/answer.ts",
      line: 4,
      model: "claude-haiku-4-5",
      params: { max_tokens: 400, temperature: 0.3 },
      prompt: { ref: "answer@1", chars: 280, sha256_8: "cafef00d" },
    },
  ],
  skipped: [],
};

const TR = '{"reins":1,"variant":"control","model":"gpt-4o-mini","prompt":"triage@1","params":{"temperature":0.2,"max_tokens":64}}';
const AN_OBJ = {
  reins: 1,
  variant: "control",
  model: "claude-haiku-4-5",
  prompt: "answer@1",
  params: { temperature: 0.3, max_tokens: 400 },
};

function setup(evalValues) {
  const tmp = mkdtempSync(join(tmpdir(), "ai-parity-"));
  const planPath = join(tmp, "plan.json");
  writeFileSync(planPath, JSON.stringify(PLAN));
  const files = [];
  for (const [feature, value] of Object.entries(evalValues)) {
    const p = join(tmp, `${feature}.json`);
    writeFileSync(p, JSON.stringify(value));
    files.push(p);
  }
  return { tmp, planPath, files };
}

function run(planPath, files) {
  return spawnSync(process.execPath, [parity, planPath, ...files], {
    encoding: "utf8",
  });
}

test("parity passes on matching eval output (string and object values)", () => {
  const { planPath, files } = setup({
    ai_triage: { enabled: true, variant: "control", value: TR },
    ai_answer: { enabled: true, value: AN_OBJ }, // no outer variant: accepted
  });
  const r = run(planPath, files);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /PASS ai_triage model=gpt-4o-mini prompt=triage@1/);
  assert.match(r.stdout, /PASS ai_answer model=claude-haiku-4-5 prompt=answer@1/);
  assert.match(r.stdout, /PARITY PASS 2\/2/);
});

test("parity passes when the outer variant is null (feature has no options)", () => {
  const { planPath, files } = setup({
    ai_triage: { enabled: true, variant: null, value: TR },
    ai_answer: { enabled: true, variant: null, value: AN_OBJ },
  });
  const r = run(planPath, files);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /PARITY PASS 2\/2/);
});

test("parity fails on a model mismatch and on a missing eval file", () => {
  const { planPath, files } = setup({
    ai_triage: {
      enabled: true,
      value:
        '{"reins":1,"variant":"control","model":"gpt-4o","prompt":"triage@1","params":{"temperature":0.2,"max_tokens":64}}',
    },
  });
  const r = run(planPath, files);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /FAIL ai_triage model: expected "gpt-4o-mini", got "gpt-4o"/);
  assert.match(r.stdout, /FAIL ai_answer no eval file/);
  assert.match(r.stdout, /PARITY FAIL 0\/2/);
});

test("parity fails when the flag is disabled", () => {
  const { planPath, files } = setup({
    ai_triage: { enabled: false, value: null },
    ai_answer: { enabled: true, value: AN_OBJ },
  });
  const r = run(planPath, files);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /FAIL ai_triage flag is disabled/);
  assert.match(r.stdout, /PARITY FAIL 1\/2/);
});

test("parity checks variant === control, inside the value and in the eval output", () => {
  const { planPath, files } = setup({
    ai_triage: {
      enabled: true,
      variant: "candidate", // outer variant from flagsmith eval
      value: TR,
    },
    ai_answer: {
      enabled: true,
      value: { ...AN_OBJ, variant: "baseline" }, // stale inner variant
    },
  });
  const r = run(planPath, files);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /FAIL ai_triage outer variant: expected "control", got "candidate"/);
  assert.match(r.stdout, /FAIL ai_answer variant: expected "control", got "baseline"/);
  assert.match(r.stdout, /PARITY FAIL 0\/2/);
});

test("eval files encoded UTF-16LE (PowerShell 5.1 redirect) are tolerated", () => {
  const { tmp, planPath, files } = setup({});
  for (const [feature, value] of [
    ["ai_triage", { enabled: true, value: TR }],
    ["ai_answer", { enabled: true, value: AN_OBJ }],
  ]) {
    const p = join(tmp, `${feature}.json`);
    writeFileSync(
      p,
      Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(JSON.stringify(value), "utf16le")])
    );
    files.push(p);
  }
  const r = run(planPath, files);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /PARITY PASS 2\/2/);
});

test("a directory argument expands to the *.json files inside it", () => {
  const { tmp, planPath } = setup({
    ai_triage: { enabled: true, value: TR },
    ai_answer: { enabled: true, value: AN_OBJ },
  });
  const r = run(planPath, [tmp]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /PARITY PASS 2\/2/);
});
