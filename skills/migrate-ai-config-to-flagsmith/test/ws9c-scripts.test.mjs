import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";
import { mkdtempSync, cpSync, writeFileSync, readFileSync, existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";

const skillRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const applyDev = join(skillRoot, "scripts", "apply-dev.mjs");
const rewriteHints = join(skillRoot, "scripts", "rewrite-hints.mjs");
const inventory = join(skillRoot, "scripts", "inventory.mjs");

const PLAN = {
  configs: [
    {
      key: "triage",
      feature: "ai_triage",
      file: "src/triage.ts",
      line: 9,
      model: "gpt-4o-mini",
      params: { temperature: 0.2, max_tokens: 64 },
      prompt: { ref: "triage@1", chars: 281, sha256_8: "f25ac2c3" },
    },
  ],
  skipped: [],
  unresolved: [],
};

// A fake flagsmith CLI: serves feature get/api POST/flag enable/eval from a state file.
const FAKE_CLI = `#!/usr/bin/env node
import { readFileSync, writeFileSync, existsSync } from "node:fs";
const state = process.argv[1] + ".state.json";
const args = process.argv.slice(2);
const store = existsSync(state) ? JSON.parse(readFileSync(state, "utf8")) : {};
const save = () => writeFileSync(state, JSON.stringify(store));
const out = (s) => { process.stdout.write(JSON.stringify(s) + "\\n"); };
if (args[0] === "feature" && args[1] === "get") {
  const f = args[2];
  if (!store[f]) process.exit(1);
  out({ default_value: store[f] });
} else if (args[0] === "api") {
  const body = JSON.parse(readFileSync(args[args.indexOf("--input") + 1], "utf8"));
  store[body.name] = body.initial_value;
  save();
  out({ name: body.name, id: 1 });
} else if (args[0] === "flag" && args[1] === "enable") {
  process.exit(0);
} else if (args[0] === "eval") {
  const f = args[1];
  if (!store[f]) process.exit(1);
  out({ enabled: true, value: store[f], variant: null });
} else {
  process.exit(2);
}
`;

function fakeCli(tmp) {
  const cliPath = join(tmp, "fake-flagsmith.mjs");
  writeFileSync(cliPath, FAKE_CLI);
  return cliPath;
}

function run(script, args, opts = {}) {
  return spawnSync(process.execPath, [script, ...args], { encoding: "utf8", ...opts });
}

test("apply-dev: creates, enables, evals and proves parity; idempotent second run", () => {
  const tmp = mkdtempSync(join(tmpdir(), "applydev-"));
  const shim = fakeCli(tmp);
  const planPath = join(tmp, "plan.json");
  writeFileSync(planPath, JSON.stringify(PLAN));
  const env = { ...process.env, FLAGSMITH_CLI_PATH: shim };

  const r1 = run(applyDev, [planPath, "--project", "1"], { env });
  assert.equal(r1.status, 0, r1.stderr + r1.stdout);
  assert.match(r1.stdout, /OK ai_triage model=gpt-4o-mini prompt=triage@1 created/);
  assert.match(r1.stdout, /PARITY PASS 1\/1/);

  const r2 = run(applyDev, [planPath, "--project", "1"], { env });
  assert.equal(r2.status, 0, r2.stderr + r2.stdout);
  assert.match(r2.stdout, /OK ai_triage .* exists/);
  assert.match(r2.stdout, /PARITY PASS 1\/1/);
});

function prepFixture(name) {
  const tmp = mkdtempSync(join(tmpdir(), "hints-"));
  const dest = join(tmp, "repo");
  cpSync(join(skillRoot, "examples", name), dest, { recursive: true });
  const inv = run(inventory, [".", "--write", "--out", "plan.json"], { cwd: dest });
  assert.equal(inv.status, 0, inv.stderr);
  spawnSync("git", ["init", "-q"], { cwd: dest });
  spawnSync("git", ["add", "-A"], { cwd: dest });
  spawnSync("git", ["commit", "-qm", "base"], { cwd: dest });
  return dest;
}

test("rewrite-hints --apply: direct client calls (fixture-agent)", () => {
  const dest = prepFixture("fixture-agent");
  const r = run(rewriteHints, ["plan.json", "--apply"], { cwd: dest });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /APPLIED \d+ edits/);
  assert.ok(existsSync(join(dest, "src", "flagsmith-ai-config.ts")), "helper created");

  const triage = readFileSync(join(dest, "src", "triage.ts"), "utf8");
  assert.match(triage, /const triageCfg = await aiCfg\('triage', \{ model: 'gpt-4o-mini', promptText: TRIAGE_SYSTEM_PROMPT/);
  assert.match(triage, /model: triageCfg\.model/);
  assert.match(triage, /content: renderPrompt\(triageCfg\.promptText, \{\}\)/);
  assert.match(triage, /import \{ aiCfg, renderPrompt \} from '\.\/flagsmith-ai-config\.js';/);
  // old values remain as defaults
  assert.match(triage, /gpt-4o-mini/);

  const answer = readFileSync(join(dest, "src", "answer.ts"), "utf8");
  assert.match(answer, /const answerCfg = await aiCfg\('answer'/);
  assert.match(answer, /model: answerCfg\.model/);
  assert.match(answer, /system:\s*renderPrompt\(answerCfg\.promptText, \{\}\)/);

  // idempotent: second run applies nothing new for the same files
  const r2 = run(rewriteHints, ["plan.json", "--apply"], { cwd: dest });
  assert.equal(r2.status, 0, r2.stderr);
  const triage2 = readFileSync(join(dest, "src", "triage.ts"), "utf8");
  assert.equal(triage2, triage, "second run must not change the file");
});

test("rewrite-hints --apply: wrapper alias + composed prompt (fixture-wrapper)", () => {
  const dest = prepFixture("fixture-wrapper");
  const r = run(rewriteHints, ["plan.json", "--apply"], { cwd: dest });
  assert.equal(r.status, 0, r.stderr + r.stdout);

  const llm = readFileSync(join(dest, "server", "llm.ts"), "utf8");
  assert.match(llm, /opts\.modelOverride \?\? \(opts\.model === 'strong' \? ENV\.llmStrong : ENV\.llmFast\)/, "wrapper honours modelOverride");
  assert.match(llm, /modelOverride\?: string;/);

  const courier = readFileSync(join(dest, "server", "agents", "courier.ts"), "utf8");
  assert.match(courier, /const courierCfg = await aiCfg\('courier', \{ model: process\.env\.LLM_FAST \|\| 'claude-haiku-4-5', promptText: sys \}\);/);
  for (const v of ["name: String(this.name)", "agenda: String(AGENDA_RULES[this.agenda])", "budget: String(budget)", "memory_line: String(this.memoryLine"]) {
    assert.ok(courier.includes(v), `missing var mapping: ${v}`);
  }
  assert.match(courier, /renderPrompt\(courierCfg\.promptText, \{/);
  assert.match(courier, /modelOverride: courierCfg\.source === 'flagsmith' \? courierCfg\.model : undefined/);
  assert.match(courier, /const courier_2Cfg = await aiCfg\('courier_2', \{ model: process\.env\.LLM_STRONG \|\| 'claude-sonnet-5-5', promptText: sys \}\);/);
  assert.match(courier, /import \{ aiCfg, renderPrompt \} from/);
});
