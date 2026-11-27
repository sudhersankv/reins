import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";

const skillRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const planToCli = join(skillRoot, "scripts", "plan-to-cli.mjs");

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
  skipped: [{ file: "src/tune.ts", line: 3, reason: "prompt not matched", model: "gpt-4o" }],
};

function setup(plan = PLAN) {
  const tmp = mkdtempSync(join(tmpdir(), "ai-plan-"));
  const planPath = join(tmp, "plan.json");
  writeFileSync(planPath, JSON.stringify(plan));
  return { tmp, planPath };
}

test("plan-to-cli output is stable: api create disabled + control value + dev enable", () => {
  const { tmp, planPath } = setup();
  const r = spawnSync(process.execPath, [planToCli, planPath, "--project", "1", "--dir", "values"], {
    encoding: "utf8",
    cwd: tmp,
  });
  assert.equal(r.status, 0, r.stderr);

  const expected = `# Flagsmith CLI migration plan - 2 config(s). REVIEW EVERY LINE BEFORE RUNNING.
# Each feature is created DISABLED with the migrated config as the control value
# (variant "control", no multivariate options), then enabled in the DEV environment
# only. Production keeps serving code defaults until the human-approved promotion
# step (SKILL.md step 7). Project id 1 (verified at plan time).
# Requires FLAGSMITH_ENVIRONMENT=<dev client-side SDK key> in the environment
# (or flagsmith.json bound to dev). Never put keys in this file; do not commit it.
# Create bodies live under values/ so flagsmith api --input needs no shell
# quoting (sh, pwsh 7 and Windows PowerShell 5.1 all work).

# ai_answer  (from src/answer.ts:4)
flagsmith api api/v1/projects/1/features/ -X POST --input values/create-ai_answer.json --json --jq '{name:.name,id:.id}'
flagsmith flag enable ai_answer --yes

# ai_triage  (from src/triage.ts:12)
flagsmith api api/v1/projects/1/features/ -X POST --input values/create-ai_triage.json --json --jq '{name:.name,id:.id}'
flagsmith flag enable ai_triage --yes

# skipped: src/tune.ts:3 - prompt not matched (model gpt-4o)
`;
  assert.equal(r.stdout, expected);

  assert.equal(
    readFileSync(join(tmp, "values", "ai_answer.json"), "utf8"),
    '{"reins":1,"variant":"control","model":"claude-haiku-4-5","prompt":"answer@1","params":{"max_tokens":400,"temperature":0.3}}'
  );
  assert.equal(
    readFileSync(join(tmp, "values", "create-ai_answer.json"), "utf8"),
    '{"name":"ai_answer","description":"AI config answer (from src/answer.ts)","initial_value":"{\\"reins\\":1,\\"variant\\":\\"control\\",\\"model\\":\\"claude-haiku-4-5\\",\\"prompt\\":\\"answer@1\\",\\"params\\":{\\"max_tokens\\":400,\\"temperature\\":0.3}}","default_enabled":false}'
  );
});

test("generated script: no --enabled, no keys, no multivariate options, ASCII only", () => {
  const { tmp, planPath } = setup();
  const r = spawnSync(process.execPath, [planToCli, planPath, "--project", "42"], {
    encoding: "utf8",
    cwd: tmp,
  });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!r.stdout.includes("--enabled"), "feature create must stay disabled");
  assert.ok(!/-e \S+/.test(r.stdout), "no -e <key> may be embedded");
  assert.ok(!r.stdout.includes("variant add"), "no multivariate options at migration");
  assert.ok(!r.stdout.includes("default_enabled\":true"));
  assert.ok(/^[\x00-\x7F]*$/.test(r.stdout), "ASCII only (PS 5.1 console safety)");
  assert.ok(r.stdout.includes("api/v1/projects/42/features/"));
});

test("--project is required and points at project list when missing", () => {
  const { tmp, planPath } = setup();
  const r = spawnSync(process.execPath, [planToCli, planPath], { encoding: "utf8", cwd: tmp });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /flagsmith project list --json --jq/);
});

test("Windows-style --dir is printed POSIX-style and --out writes UTF-8", () => {
  const { tmp, planPath } = setup();
  const outFile = join(tmp, "script.sh");
  const r = spawnSync(
    process.execPath,
    [planToCli, planPath, "--project", "1", "--dir", "a\\b", "--out", outFile],
    { encoding: "utf8", cwd: tmp }
  );
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "", "--out must not print the script");
  const script = readFileSync(outFile, "utf8");
  assert.ok(!script.includes("a\\b"), "no backslashes in the generated script");
  assert.ok(script.includes("under a/b/"));
  const raw = readFileSync(outFile);
  assert.notEqual(raw[0], 0xff, "no UTF-16 BOM");
});

test("plan files encoded UTF-16LE (PowerShell 5.1 redirect) are tolerated", () => {
  const { tmp, planPath } = setup();
  const utf16 = Buffer.concat([
    Buffer.from([0xff, 0xfe]),
    Buffer.from(JSON.stringify(PLAN), "utf16le"),
  ]);
  writeFileSync(planPath, utf16);
  const r = spawnSync(process.execPath, [planToCli, planPath, "--project", "1"], { encoding: "utf8", cwd: tmp });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /flagsmith api api\/v1\/projects\/1\/features\//);
});
