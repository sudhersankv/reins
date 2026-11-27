#!/usr/bin/env node
/**
 * parity.mjs — prove each migrated feature returns exactly the old hard-coded
 * values (skill step 5). Zero deps, Node 18+.
 *
 * Usage:
 *   node scripts/parity.mjs plan.json <eval-file.json | eval-dir> [...]
 *
 * Each eval file is the output of:
 *   flagsmith eval <feature> --identity <id> --json --jq '{enabled:.enabled,value:.value,variant:.variant}' > <feature>.json
 * The file's basename (minus .json) must be the feature name, e.g. ai_triage.json.
 * A directory argument expands to every *.json inside it (shells that don't
 * glob, e.g. Windows PowerShell). UTF-8, UTF-8 BOM and UTF-16LE BOM files are
 * all accepted (PowerShell 5.1 `>` writes UTF-16LE).
 *
 * Checks per config: flag enabled, value parses as AIConfigValue v1
 * (reins === 1, variant === "control", model, prompt ref, params) and, when
 * the eval output carries the outer `.variant`, it is "control" or null.
 *
 * Prints one receipt line per config plus an overall PARITY PASS/FAIL line.
 * Exit code 0 only when every config matches.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";

function canon(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canon).join(",")}]`;
  return `{${Object.keys(v)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canon(v[k])}`)
    .join(",")}}`;
}

// Decode a buffer that may be UTF-8, UTF-8 with BOM, or UTF-16LE with BOM
// (Windows PowerShell 5.1 `>` / Out-File default).
function decodeText(buf) {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.subarray(2).toString("utf16le");
  }
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.subarray(3).toString("utf8");
  }
  return buf.toString("utf8").replace(/^\uFEFF/, "");
}

function readJson(path) {
  return JSON.parse(decodeText(readFileSync(path)));
}

function check(cfg, evalJson) {
  const fails = [];
  const enabled = evalJson?.enabled ?? evalJson?.feature_state?.enabled;
  let value = evalJson?.value ?? evalJson?.feature_state?.value;
  if (enabled !== undefined && enabled !== true) fails.push("flag is disabled");
  // A freshly migrated feature has no multivariate options: the eval's outer
  // variant is "control" or absent/null (both are fine, verified live).
  if (evalJson?.variant != null && evalJson.variant !== "control") {
    fails.push(`outer variant: expected "control", got ${canon(evalJson.variant)}`);
  }
  if (typeof value === "string") {
    try {
      value = JSON.parse(value.replace(/^\uFEFF/, ""));
    } catch {
      fails.push("value is not valid JSON");
      value = null;
    }
  }
  if (value === undefined || value === null || typeof value !== "object") {
    fails.push("no object value in eval output");
    return fails;
  }
  if (value.reins !== 1) fails.push(`reins: expected 1, got ${canon(value.reins)}`);
  if (value.variant !== "control") {
    fails.push(`variant: expected "control", got ${canon(value.variant)}`);
  }
  if (cfg.model != null && value.model !== cfg.model) {
    fails.push(`model: expected ${canon(cfg.model)}, got ${canon(value.model)}`);
  }
  if (cfg.prompt && value.prompt !== cfg.prompt.ref) {
    fails.push(`prompt: expected ${canon(cfg.prompt.ref)}, got ${canon(value.prompt)}`);
  }
  const wantParams = cfg.params ?? {};
  const gotParams = value.params ?? {};
  if (canon(gotParams) !== canon(wantParams)) {
    fails.push(`params: expected ${canon(wantParams)}, got ${canon(gotParams)}`);
  }
  return fails;
}

function expandArgs(args) {
  const files = [];
  for (const a of args) {
    if (statSync(a, { throwIfNoEntry: false })?.isDirectory()) {
      for (const f of readdirSync(a).sort()) {
        if (f.endsWith(".json")) files.push(join(a, f));
      }
    } else {
      files.push(a);
    }
  }
  return files;
}

function main() {
  const [planPath, ...rest] = process.argv.slice(2);
  if (!planPath || rest.length === 0) {
    console.error("usage: parity.mjs <plan.json> <eval-file.json | eval-dir> [...]");
    process.exit(2);
  }
  const plan = readJson(planPath);
  const evals = new Map();
  for (const f of expandArgs(rest)) {
    const feature = basename(f).replace(/\.json$/i, "");
    evals.set(feature, readJson(f));
  }

  let pass = 0;
  for (const cfg of plan.configs) {
    const ej = evals.get(cfg.feature);
    evals.delete(cfg.feature);
    const fails = ej === undefined ? [`no eval file (expected ${cfg.feature}.json)`] : check(cfg, ej);
    if (fails.length === 0) {
      pass++;
      const params = canon(cfg.params ?? {});
      console.log(
        `PASS ${cfg.feature} model=${cfg.model} prompt=${cfg.prompt ? cfg.prompt.ref : "-"} params=${params}`
      );
    } else {
      console.log(`FAIL ${cfg.feature} ${fails.join("; ")}`);
    }
  }
  for (const extra of evals.keys()) {
    console.error(`parity: ignoring eval file for unknown feature ${extra}`);
  }

  const total = plan.configs.length;
  console.log(pass === total ? `PARITY PASS ${pass}/${total}` : `PARITY FAIL ${pass}/${total}`);
  process.exit(pass === total ? 0 : 1);
}

main();
