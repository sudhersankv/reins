#!/usr/bin/env node
/**
 * preflight.mjs — one call for the whole preflight (replaces 4 CLI calls):
 * auth, instance, project id, dev environment. One line of output.
 *
 * Usage: node scripts/preflight.mjs
 * Exit 0 when authenticated with a project and a dev environment resolved.
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const CLI = process.env.FLAGSMITH_CLI_PATH || join(process.env.USERPROFILE ?? "", ".local", "bin", "flagsmith.exe");

function fsx(args) {
  const viaNode = CLI.endsWith(".mjs");
  const r = spawnSync(viaNode ? process.execPath : CLI, viaNode ? [CLI, ...args] : args, { encoding: "utf8" });
  return { status: r.status ?? 1, stdout: (r.stdout ?? "").trim(), stderr: (r.stderr ?? "").trim() };
}

function j1(r, fallback = null) {
  try {
    return JSON.parse(r.stdout);
  } catch {
    return fallback;
  }
}

const auth = j1(fsx(["auth", "status", "--json", "--jq", "{kind:.kind,credentialSource:.credentialSource}"]));
const cfg = j1(fsx(["config", "--json", "--jq", "{apiUrl:.apiUrl.value,project:.project.value,environment:.environment.value}"]));
const envs = j1(fsx(["environment", "list", "--json", "--jq", ".[] | {name:.name,key:.api_key}"]));
const envList = Array.isArray(envs) ? envs : envs ? [envs] : [];

const envName = envList.find((e) => e.key === cfg?.environment)?.name ?? "?";
const project = cfg?.project ?? "?";
const api = cfg?.apiUrl ?? "?";

if (!auth || !cfg || envList.length === 0) {
  console.error(`preflight FAILED: auth=${auth ? "ok" : "FAILED"} config=${cfg ? "ok" : "FAILED"} environments=${envList.length}`);
  process.exit(1);
}
console.log(
  `OK auth=${auth.kind} api=${api} project=${project} env=${envName} (key ${String(cfg.environment).slice(0, 6)}...) — Development only; never pass -e <prod key>`
);
