#!/usr/bin/env node
/**
 * plan-to-cli.mjs - turn an inventory plan into the exact Flagsmith CLI
 * commands, printed as a reviewable script (skill step 3). Zero deps, Node 18+.
 *
 * Usage:
 *   node scripts/plan-to-cli.mjs plan.json --project <id> [--dir .flagsmith-migrate] [--out create-dev-flags.sh]
 *
 * Per config it writes:
 *   <dir>/create-<feature>.json  - the `flagsmith api` POST body (creates the
 *                                  feature DISABLED, control value = the
 *                                  migrated config, no multivariate options)
 *   <dir>/<feature>.json         - the AIConfigValue v1 record (for step 7)
 * and prints per config:
 *   flagsmith api api/v1/projects/<id>/features/ -X POST --input <dir>/create-<feature>.json --json --jq '{name:.name,id:.id}'
 *   flagsmith flag enable <feature> --yes
 *
 * The api+--input path needs no shell quoting at all, so the generated script
 * runs identically in sh, pwsh 7 and Windows PowerShell 5.1. An inline
 * `--value '<json>'` alternative (sh only) is documented in
 * references/cli-cheatsheet.md. Output is ASCII-only (PS 5.1 console safety).
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname, resolve } from "node:path";

// Decode a buffer that may be UTF-8, UTF-8 with BOM, or UTF-16LE with BOM
// (Windows PowerShell 5.1 `>` / Out-File default).
export function decodeText(buf) {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.subarray(2).toString("utf16le");
  }
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.subarray(3).toString("utf8");
  }
  return buf.toString("utf8").replace(/^\uFEFF/, "");
}

function aiConfigValue(cfg) {
  const v = { reins: 1, variant: "control" };
  v.model = cfg.model;
  if (cfg.prompt) v.prompt = cfg.prompt.ref;
  if (cfg.params && Object.keys(cfg.params).length > 0) v.params = cfg.params;
  return v;
}

function createBody(cfg, value) {
  return {
    name: cfg.feature,
    description: `AI config ${cfg.key} (from ${cfg.file})`.replace(/["$`\\]/g, ""),
    initial_value: JSON.stringify(value),
    default_enabled: false,
  };
}

function main() {
  const args = process.argv.slice(2);
  let planPath = null;
  let dir = ".flagsmith-migrate";
  let out = null;
  let project = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--dir") dir = args[++i];
    else if (args[i] === "--out") out = args[++i];
    else if (args[i] === "--project") project = args[++i];
    else if (!args[i].startsWith("-") || args[i] === "-") planPath = args[i];
  }
  if (!planPath) {
    console.error("usage: plan-to-cli.mjs <plan.json|-> --project <id> [--dir D] [--out FILE]");
    process.exit(2);
  }
  if (!project) {
    console.error(
      "plan-to-cli: no --project given; find the id with: flagsmith project list --json --jq '.[] | {name:.name,id:.id}'"
    );
    process.exit(2);
  }

  const raw = decodeText(readFileSync(planPath === "-" ? 0 : planPath));
  const plan = JSON.parse(raw);
  if (!Array.isArray(plan.configs)) {
    console.error("plan-to-cli: plan has no configs array");
    process.exit(2);
  }

  mkdirSync(dir, { recursive: true });
  const posixDir = dir.replace(/\\/g, "/").replace(/\/+$/, "");
  const configs = [...plan.configs].sort((a, b) =>
    a.feature.localeCompare(b.feature)
  );

  const lines = [];
  lines.push(`# Flagsmith CLI migration plan - ${configs.length} config(s). REVIEW EVERY LINE BEFORE RUNNING.`);
  lines.push(`# Each feature is created DISABLED with the migrated config as the control value`);
  lines.push(`# (variant "control", no multivariate options), then enabled in the DEV environment`);
  lines.push(`# only. Production keeps serving code defaults until the human-approved promotion`);
  lines.push(`# step (SKILL.md step 7). Project id ${project} (verified at plan time).`);
  lines.push(`# Requires FLAGSMITH_ENVIRONMENT=<dev client-side SDK key> in the environment`);
  lines.push(`# (or flagsmith.json bound to dev). Never put keys in this file; do not commit it.`);
  lines.push(`# Create bodies live under ${posixDir}/ so flagsmith api --input needs no shell`);
  lines.push(`# quoting (sh, pwsh 7 and Windows PowerShell 5.1 all work).`);
  let written = 0;
  for (const cfg of configs) {
    lines.push("");
    if (!cfg.model || !cfg.prompt) {
      lines.push(`# SKIPPED ${cfg.feature} (${cfg.file}:${cfg.line}): ${cfg.model ? "prompt not matched" : "no model"} - SPEC requires both; fix the plan first.`);
      continue;
    }
    const value = aiConfigValue(cfg);
    writeFileSync(join(dir, `${cfg.feature}.json`), JSON.stringify(value), "utf8");
    writeFileSync(join(dir, `create-${cfg.feature}.json`), JSON.stringify(createBody(cfg, value)), "utf8");
    written++;
    lines.push(`# ${cfg.feature}  (from ${cfg.file}:${cfg.line})`);
    lines.push(
      `flagsmith api api/v1/projects/${project}/features/ -X POST --input ${posixDir}/create-${cfg.feature}.json --json --jq '{name:.name,id:.id}'`
    );
    lines.push(`flagsmith flag enable ${cfg.feature} --yes`);
  }
  if ((plan.skipped ?? []).length > 0) lines.push("");
  for (const s of plan.skipped ?? []) {
    lines.push(`# skipped: ${s.file}:${s.line} - ${s.reason}${s.model ? ` (model ${s.model})` : ""}`);
  }

  const script = lines.join("\n") + "\n";
  console.error(`plan-to-cli: wrote ${written * 2} file(s) to ${posixDir}` + (out ? `, script -> ${out}` : ""));
  if (out) {
    mkdirSync(dirname(resolve(out)), { recursive: true });
    writeFileSync(resolve(out), script, "utf8");
  } else {
    process.stdout.write(script);
  }
}

main();
