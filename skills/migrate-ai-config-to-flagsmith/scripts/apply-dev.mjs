#!/usr/bin/env node
/**
 * apply-dev.mjs — apply an inventory plan to the DEV Flagsmith environment in
 * one shot (replaces SKILL.md steps 3+5): create each feature DISABLED with
 * the control value, enable it in the dev environment, eval it, and prove
 * parity. Idempotent: an existing feature whose value already matches is ok;
 * a mismatch stops with an error (never clobbers).
 *
 * Usage:
 *   node scripts/apply-dev.mjs <plan.json> --project <id>
 *
 * Env: the Flagsmith CLI's own (host-scoped admin key, FLAGSMITH_API_URL,
 * FLAGSMITH_PROJECT, FLAGSMITH_ENVIRONMENT = dev client-side key).
 *
 * Output (compact receipts only):
 *   OK ai_kk_courier model=claude-haiku-4-5 prompt=kk_courier@1 created
 *   OK ai_kk_triage model=gpt-4o-mini prompt=triage@1 exists
 *   PARITY PASS 3/3
 * Exit 0 only on PARITY PASS; otherwise non-zero with one FAIL line per config.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const SKILL_SCRIPTS = dirname(fileURLToPath(import.meta.url));
const CLI = process.env.FLAGSMITH_CLI_PATH || join(process.env.USERPROFILE ?? "", ".local", "bin", "flagsmith.exe");

function decodeText(buf) {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString("utf16le");
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.subarray(3).toString("utf8");
  return buf.toString("utf8").replace(/^﻿/, "");
}

function aiConfigValue(cfg) {
  const v = { reins: 1, variant: "control" };
  v.model = cfg.model;
  if (cfg.prompt) v.prompt = cfg.prompt.ref;
  if (cfg.params && Object.keys(cfg.params).length > 0) v.params = cfg.params;
  return v;
}

function fsx(args) {
  const viaNode = CLI.endsWith(".mjs");
  const r = spawnSync(viaNode ? process.execPath : CLI, viaNode ? [CLI, ...args] : args, { encoding: "utf8" });
  return { status: r.status ?? 1, stdout: (r.stdout ?? "").trim(), stderr: (r.stderr ?? "").trim() };
}

function main() {
  const args = process.argv.slice(2);
  let planPath = null;
  let project = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--project") project = args[++i];
    else if (!args[i].startsWith("-")) planPath = args[i];
  }
  if (!planPath || !project) {
    console.error("usage: apply-dev.mjs <plan.json> --project <id>");
    process.exit(2);
  }
  const plan = JSON.parse(decodeText(readFileSync(planPath)));
  const tmp = mkdtempSync(join(tmpdir(), "apply-dev-"));
  const evalsDir = join(tmp, "evals");
  mkdirSync(evalsDir, { recursive: true });

  let failed = false;
  const receipts = [];
  for (const cfg of plan.configs) {
    if (!cfg.model || !cfg.prompt) {
      receipts.push(`FAIL ${cfg.feature} plan entry missing model or prompt`);
      failed = true;
      continue;
    }
    const value = aiConfigValue(cfg);
    const valueStr = JSON.stringify(value);

    // idempotency: existing feature must already carry the same control value
    const get = fsx(["feature", "get", cfg.feature, "--json", "--jq", "{default_value:.default_value}"]);
    let state = "created";
    if (get.status === 0) {
      try {
        const cur = JSON.parse(get.stdout).default_value;
        if (cur !== valueStr) {
          receipts.push(`FAIL ${cfg.feature} exists with a different value — refusing to overwrite; reconcile by hand`);
          failed = true;
          continue;
        }
        state = "exists";
      } catch {
        receipts.push(`FAIL ${cfg.feature} exists; unreadable value — reconcile by hand`);
        failed = true;
        continue;
      }
    } else {
      const body = join(tmp, `create-${cfg.feature}.json`);
      writeFileSync(
        body,
        JSON.stringify({
          name: cfg.feature,
          description: `AI config ${cfg.key} (from ${cfg.file})`.replace(/["$`\\]/g, ""),
          initial_value: valueStr,
          default_enabled: false,
        })
      );
      const create = fsx(["api", `api/v1/projects/${project}/features/`, "-X", "POST", "--input", body, "--json", "--jq", "{name:.name,id:.id}"]);
      if (create.status !== 0) {
        receipts.push(`FAIL ${cfg.feature} create: ${create.stderr.slice(0, 200) || create.stdout.slice(0, 200)}`);
        failed = true;
        continue;
      }
    }

    const enable = fsx(["flag", "enable", cfg.feature, "--yes"]);
    if (enable.status !== 0) {
      receipts.push(`FAIL ${cfg.feature} enable: ${enable.stderr.slice(0, 200)}`);
      failed = true;
      continue;
    }

    const ev = fsx(["eval", cfg.feature, "--identity", "migrate-check", "--json", "--jq", "{enabled:.enabled,value:.value,variant:.variant}"]);
    if (ev.status !== 0) {
      receipts.push(`FAIL ${cfg.feature} eval: ${ev.stderr.slice(0, 200)}`);
      failed = true;
      continue;
    }
    writeFileSync(join(evalsDir, `${cfg.feature}.json`), ev.stdout + "\n", { flag: "w" });
    receipts.push(`OK ${cfg.feature} model=${cfg.model} prompt=${cfg.prompt.ref} ${state}`);
  }

  // parity over everything that got this far
  const parity = spawnSync(process.execPath, [join(SKILL_SCRIPTS, "parity.mjs"), planPath, evalsDir], { encoding: "utf8" });
  const lines = (parity.stdout ?? "").trim().split("\n");
  const summary = lines.pop() ?? "PARITY FAIL";
  const pass = !failed && parity.status === 0;

  for (const r of receipts) console.log(r);
  if (!pass) for (const l of lines) if (l.startsWith("FAIL ")) console.log(l);
  console.log(summary);
  process.exit(pass ? 0 : 1);
}

main();
