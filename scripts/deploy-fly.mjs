#!/usr/bin/env node
/**
 * deploy-fly.mjs — one-command self-hosted Reins stack on Fly.io.
 *
 *   node scripts/deploy-fly.mjs --prefix <name> [--region sjc] [--with-langfuse] [--org personal] [--yes]
 *   node scripts/deploy-fly.mjs --prefix <name> --destroy [--yes]
 *
 * Creates: Fly Managed Postgres, Flagsmith (pinned official image, bootstrapped via API),
 * the Reins control service, and optionally the self-hosted Langfuse v3 stack.
 * Idempotent + resumable: state lives in .reins-deploy/<prefix>.json (contains secrets —
 * keep it private, it is gitignored via the repo's .gitignore entry for .reins-deploy/).
 *
 * Safety:
 *  - refuses to touch anything not recorded in its own state file;
 *  - refuses prefixes that would collide with the live demo stack (prefix "reins" and the
 *    reins-* app/cluster names are hard-denied);
 *  - never prints secret values to stdout.
 *
 * Zero dependencies, Node 22+, Windows/macOS/Linux. Never uses local Docker.
 */
import { spawnSync } from "node:child_process";
import {
  readFileSync, writeFileSync, mkdirSync, existsSync, rmSync, readdirSync,
} from "node:fs";
import { randomBytes, randomInt } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// ---------------------------------------------------------------------------
// Args & constants
// ---------------------------------------------------------------------------

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const STATE_DIR = join(REPO_ROOT, ".reins-deploy");

const PROTECTED_APPS = new Set([
  "reins-flagsmith", "reins-control", "reins-langfuse",
  "reins-langfuse-worker", "reins-langfuse-clickhouse", "reins-langfuse-valkey",
]);
const PROTECTED_MPG = new Set(["reins-pg", "1zvn90kwv8x0kpew"]);

function parseArgs(argv) {
  const args = { region: "sjc", org: "personal", withLangfuse: false, yes: false, destroy: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--prefix") args.prefix = argv[++i];
    else if (a === "--region") args.region = argv[++i];
    else if (a === "--org") args.org = argv[++i];
    else if (a === "--with-langfuse") args.withLangfuse = true;
    else if (a === "--yes" || a === "-y") args.yes = true;
    else if (a === "--destroy") args.destroy = true;
    else if (a === "--help" || a === "-h") {
      console.log("Usage: node scripts/deploy-fly.mjs --prefix <name> [--region sjc] [--with-langfuse] [--org personal] [--yes] [--destroy]");
      process.exit(0);
    } else throw new Error(`unknown argument: ${a}`);
  }
  if (!args.prefix) throw new Error("--prefix is required");
  if (!/^[a-z][a-z0-9-]{1,20}$/.test(args.prefix)) {
    throw new Error("--prefix must match /^[a-z][a-z0-9-]{1,20}$/ (lowercase letters, digits, dashes)");
  }
  if (args.prefix === "reins" || args.prefix.startsWith("reins-")) {
    throw new Error(`prefix "${args.prefix}" is denied: it collides with the live demo stack (reins-*)`);
  }
  const names = namesFor(args.prefix);
  for (const n of Object.values(names.apps)) {
    if (PROTECTED_APPS.has(n)) throw new Error(`prefix "${args.prefix}" would target protected app "${n}"`);
  }
  if (PROTECTED_MPG.has(names.mpg)) throw new Error(`prefix "${args.prefix}" would target protected cluster "${names.mpg}"`);
  return args;
}

function namesFor(prefix) {
  return {
    mpg: `${prefix}-pg`,
    apps: {
      flagsmith: `${prefix}-flagsmith`,
      control: `${prefix}-control`,
      langfuseWeb: `${prefix}-langfuse`,
      langfuseWorker: `${prefix}-langfuse-worker`,
      clickhouse: `${prefix}-langfuse-clickhouse`,
      valkey: `${prefix}-langfuse-valkey`,
    },
    bucket: `${prefix}-langfuse-events`,
  };
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const log = (msg) => console.log(`\x1b[36m▸\x1b[0m ${msg}`);
const ok = (msg) => console.log(`\x1b[32m✓\x1b[0m ${msg}`);
const warn = (msg) => console.log(`\x1b[33m!\x1b[0m ${msg}`);
const die = (msg) => { console.error(`\x1b[31m✗ ${msg}\x1b[0m`); process.exit(1); };

/** Run a command, capture output, throw on failure. Args array: no shell interpolation. */
function run(cmd, args, { cwd, allowFail = false, quiet = false, timeoutMs = 0 } = {}) {
  if (!quiet) log(`$ ${cmd} ${args.join(" ")}`);
  const res = spawnSync(cmd, args, {
    cwd: cwd || REPO_ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: timeoutMs || 0,
    shell: false,
    windowsHide: true,
  });
  const out = (res.stdout || "") + (res.stderr || "");
  if (res.error && !allowFail) die(`${cmd} failed to start: ${res.error.message}`);
  if (res.status !== 0 && !allowFail) {
    die(`${cmd} ${args.join(" ")} exited ${res.status}:\n${out.slice(-2000)}`);
  }
  return { status: res.status ?? 1, out };
}

const rand = {
  hex: (n) => randomBytes(n).toString("hex"),
  b64url: (n) => randomBytes(n).toString("base64url"),
  suffix: (n = 4) => Array.from({ length: n }, () => "abcdefghijklmnopqrstuvwxyz0123456789"[randomInt(36)]).join(""),
};

async function http(method, url, { body, headers = {}, timeoutMs = 30000 } = {}) {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
    redirect: "manual",
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, json, headers: res.headers };
}

const listOf = (j) => (Array.isArray(j) ? j : j.results || []);

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

function statePath(prefix) { return join(STATE_DIR, `${prefix}.json`); }

function loadState(prefix) {
  const p = statePath(prefix);
  if (existsSync(p)) return JSON.parse(readFileSync(p, "utf8"));
  return { prefix, createdAt: new Date().toISOString(), steps: {}, mpg: null, apps: {}, flagsmith: {}, control: {}, langfuse: {} };
}

function saveState(state) {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(statePath(state.prefix), JSON.stringify(state, null, 2));
}

// ---------------------------------------------------------------------------
// fly helpers
// ---------------------------------------------------------------------------

function flyApps(org) {
  const { out } = run("fly", ["apps", "list", "-o", org, "--json"], { quiet: true });
  try { return JSON.parse(out); } catch { die("could not parse `fly apps list --json`"); }
}

function appExists(apps, name) { return apps.some((a) => (a.Name || a.name) === name); }

function ensureApp(state, apps, org, name, role) {
  state.apps[role] = state.apps[role] || name;
  if (state.steps[`app:${name}`]) { ok(`app ${name} already created (state)`); return; }
  if (appExists(apps, name)) {
    die(`app "${name}" already exists on Fly but is NOT in this deploy's state. ` +
      `Refusing to touch it. Pick another --prefix or destroy manually if it is yours.`);
  }
  run("fly", ["apps", "create", name, "-o", org]);
  state.steps[`app:${name}`] = new Date().toISOString();
  saveState(state);
  ok(`app ${name} created`);
}

function setSecrets(app, secrets, label) {
  const args = ["secrets", "set", "-a", app];
  for (const [k, v] of Object.entries(secrets)) args.push(`${k}=${v}`);
  run("fly", args, { quiet: true });
  ok(`secrets set on ${app} (${label}: ${Object.keys(secrets).length} values, not shown)`);
}

async function waitForHttp(url, { tries = 90, intervalMs = 5000, expect = 200, label } = {}) {
  log(`waiting for ${label || url} ...`);
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (res.status === expect) { ok(`${label || url} is up`); return true; }
    } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, intervalMs));
    if ((i + 1) % 12 === 0) log(`  still waiting (${Math.round(((i + 1) * intervalMs) / 60000)} min)...`);
  }
  die(`timed out waiting for ${url}`);
}

// ---------------------------------------------------------------------------
// Step 1: preflight
// ---------------------------------------------------------------------------

function preflight(args) {
  log("preflight: checking fly CLI and auth");
  const v = run("fly", ["version"], { quiet: true });
  if (!/fly/i.test(v.out)) die("fly CLI not found. Install: https://fly.io/docs/flyctl/install/");
  const w = run("fly", ["auth", "whoami"], { quiet: true, allowFail: true });
  if (w.status !== 0) die("not logged in. Run: fly auth login");
  ok(`fly ok, logged in as ${w.out.trim().split("\n")[0]}`);
  const apps = flyApps(args.org);
  return { apps };
}

// ---------------------------------------------------------------------------
// Step 2: Managed Postgres
// ---------------------------------------------------------------------------

function ensureMpg(state, args) {
  if (state.mpg?.id) { ok(`mpg cluster ${state.mpg.name} (${state.mpg.id}) exists (state)`); }
  else {
    log(`creating Fly Managed Postgres ${state.prefix}-pg (Basic, PG16, ${args.region})`);
    const { out } = run("fly", ["mpg", "create", "-n", `${state.prefix}-pg`, "--plan", "Basic",
      "--region", args.region, "--pg-major-version", "16", "--volume-size", "10", "-o", args.org],
      { timeoutMs: 600000 });
    const id = (out.match(/ID:\s*([a-z0-9]+)/i) || [])[1];
    if (!id) die(`could not parse cluster id from mpg create output:\n${out.slice(-1000)}`);
    state.mpg = { id, name: `${state.prefix}-pg`, region: args.region, databases: [], users: {} };
    saveState(state);
    ok(`mpg cluster ${id} ready`);
  }
  const id = state.mpg.id;

  // databases
  const dbsWanted = ["flagsmith", "reins", ...(state.withLangfuse ? ["langfuse"] : [])];
  const existing = run("fly", ["mpg", "databases", "list", id], { quiet: true }).out;
  for (const db of dbsWanted) {
    if (new RegExp(`\\b${db}\\b`).test(existing)) { ok(`database ${db} exists`); }
    else {
      run("fly", ["mpg", "databases", "create", id, "-n", db]);
      ok(`database ${db} created`);
    }
    if (!state.mpg.databases.includes(db)) state.mpg.databases.push(db);
  }

  // users (rotate to obtain a known password; store it in state)
  const usersWanted = ["flagsmith", "reins", ...(state.withLangfuse ? ["langfuse"] : [])];
  const existingUsers = run("fly", ["mpg", "users", "list", id], { quiet: true }).out;
  for (const u of usersWanted) {
    if (!new RegExp(`\\b${u}\\b`).test(existingUsers)) {
      run("fly", ["mpg", "users", "create", id, "-u", u, "-r", "schema_admin"]);
      ok(`user ${u} created`);
    } else ok(`user ${u} exists`);
    if (!state.mpg.users[u]) {
      const { out } = run("fly", ["mpg", "users", "rotate-password", id, "-u", u, "--yes"]);
      const pw = (out.match(/Password:\s*(\S+)/) || [])[1];
      if (!pw) die(`could not obtain password for mpg user ${u}`);
      state.mpg.users[u] = { password: pw };
      ok(`password stored for mpg user ${u} (in state file)`);
    }
  }
  saveState(state);
}

const mpgHost = (state) => `direct.${state.mpg.id}.flympg.net`;
function dbUrl(state, user, db, { jitOff = false } = {}) {
  const base = `postgres://${user}:${encodeURIComponent(state.mpg.users[user].password)}@${mpgHost(state)}:5432/${db}?sslmode=require`;
  // Flagsmith issue #9132: JIT makes experiment event lookups time out. Fly MPG forbids
  // ALTER DATABASE/ROLE, so apply jit=off per connection via libpq options (see docs/infra.md).
  return jitOff ? `${base}&options=-c%20jit%3Doff` : base;
}

// ---------------------------------------------------------------------------
// Step 3: Flagsmith app
// ---------------------------------------------------------------------------

function renderFlagsmithToml(state, args) {
  const tpl = readFileSync(join(REPO_ROOT, "deploy", "flagsmith", "fly.toml"), "utf8");
  const appName = state.names.apps.flagsmith;
  const out = tpl
    .replace(`app = "reins-flagsmith"`, `app = "${appName}"`)
    .replaceAll("reins-flagsmith.fly.dev", `${appName}.fly.dev`)
    .replace(`primary_region = "sjc"`, `primary_region = "${args.region}"`);
  const dir = join(STATE_DIR, state.prefix);
  mkdirSync(dir, { recursive: true });
  const p = join(dir, "flagsmith.fly.toml");
  writeFileSync(p, out);
  return p;
}

function deployFlagsmith(state, args) {
  const app = state.names.apps.flagsmith;
  const fs = state.flagsmith;
  fs.djangoSecretKey = fs.djangoSecretKey || rand.b64url(48);
  fs.warehouseSecret = fs.warehouseSecret || rand.b64url(32);
  saveState(state);
  setSecrets(app, {
    DATABASE_URL: dbUrl(state, "flagsmith", "flagsmith", { jitOff: true }),
    DJANGO_SECRET_KEY: fs.djangoSecretKey,
    WAREHOUSE_CREDENTIALS_SECRET: fs.warehouseSecret,
  }, "flagsmith");
  const cfg = renderFlagsmithToml(state, args);
  run("fly", ["deploy", "-c", cfg], { timeoutMs: 900000 });
}

// ---------------------------------------------------------------------------
// Step 4: Flagsmith bootstrap via API (mirrors docs/infra.md exactly)
// ---------------------------------------------------------------------------

async function bootstrapFlagsmith(state) {
  const fs = state.flagsmith;
  const base = fs.url;
  fs.adminEmail = fs.adminEmail || "admin@reins.dev";
  fs.adminPassword = fs.adminPassword || rand.b64url(24);

  // signup (idempotent; skipped when the admin was already created — PREVENT_SIGNUP
  // is set at the end of a successful run, which makes re-signup 401)
  const adminExists = fs.adminCreated || fs.masterApiKey || state.steps["flagsmith:hardened"];
  if (!adminExists) {
    const su = await http("POST", `${base}/api/v1/auth/users/`, {
      body: { email: fs.adminEmail, password: fs.adminPassword, first_name: "Reins", last_name: "Admin" },
    });
    if (su.status !== 201 && su.status !== 400) die(`signup failed: ${su.status} ${JSON.stringify(su.json).slice(0, 300)}`);
    fs.adminCreated = true;
    saveState(state);
    ok(`admin user ${fs.adminEmail} ready`);
  } else ok(`admin user ${fs.adminEmail} exists (state)`);

  // login
  const login = await http("POST", `${base}/api/v1/auth/login/`, {
    body: { email: fs.adminEmail, password: fs.adminPassword },
  });
  if (login.status !== 200) die(`login failed: ${login.status} ${JSON.stringify(login.json).slice(0, 300)}`);
  const token = login.json.key;
  const T = { Authorization: "Token " + token };
  ok("admin login ok");

  // organisation
  const orgs = listOf((await http("GET", `${base}/api/v1/organisations/`, { headers: T })).json);
  let org = orgs.find((o) => o.name === "Reins");
  if (!org) org = (await http("POST", `${base}/api/v1/organisations/`, { body: { name: "Reins" }, headers: T })).json;
  fs.orgId = org.id;
  ok(`organisation "Reins" id=${org.id}`);

  // project
  const projs = listOf((await http("GET", `${base}/api/v1/projects/?organisation=${org.id}`, { headers: T })).json);
  let proj = projs.find((p) => p.name === "Reins Demo");
  if (!proj) proj = (await http("POST", `${base}/api/v1/projects/`, { body: { name: "Reins Demo", organisation: org.id }, headers: T })).json;
  fs.projectId = proj.id;
  ok(`project "Reins Demo" id=${proj.id}`);

  // environments
  const envs = listOf((await http("GET", `${base}/api/v1/environments/?project=${proj.id}`, { headers: T })).json);
  const ensureEnv = async (name) => {
    let e = envs.find((x) => x.name === name);
    if (!e) e = (await http("POST", `${base}/api/v1/environments/`, { body: { name, project: proj.id }, headers: T })).json;
    return e;
  };
  const dev = await ensureEnv("Development");
  const prod = await ensureEnv("Production");
  fs.envDev = { id: dev.id, clientKey: dev.api_key };
  fs.envProd = { id: prod.id, clientKey: prod.api_key };
  ok(`environments Development(id=${dev.id}) + Production(id=${prod.id})`);

  // server-side keys
  const ensureServerKey = async (envKey, name) => {
    const existing = listOf((await http("GET", `${base}/api/v1/environments/${envKey}/api-keys/`, { headers: T })).json);
    const found = existing.find((k) => k.name === name);
    if (found) return state.flagsmith.serverKeys?.[name] || null;
    const r = await http("POST", `${base}/api/v1/environments/${envKey}/api-keys/`, { body: { name }, headers: T });
    return r.json.key;
  };
  fs.serverKeys = fs.serverKeys || {};
  const devSrv = await ensureServerKey(dev.api_key, "reins-dev-server");
  if (devSrv) fs.serverKeys["reins-dev-server"] = devSrv;
  const prodSrv = await ensureServerKey(prod.api_key, "reins-prod-server");
  if (prodSrv) fs.serverKeys["reins-prod-server"] = prodSrv;
  if (!fs.serverKeys["reins-dev-server"] || !fs.serverKeys["reins-prod-server"]) {
    die("server-side keys exist on Flagsmith but their values are not in state and cannot be re-read. " +
      "Delete the keys in the Flagsmith UI and re-run, or restore the state file.");
  }
  ok("server-side keys ready");

  // master API key
  if (!fs.masterApiKey) {
    const maks = listOf((await http("GET", `${base}/api/v1/organisations/${org.id}/master-api-keys/`, { headers: T })).json);
    const found = maks.find((k) => k.name === "reins-automation");
    if (found) die("master API key 'reins-automation' exists but its value is not in state. Delete it in the UI and re-run.");
    const mak = await http("POST", `${base}/api/v1/organisations/${org.id}/master-api-keys/`, { body: { name: "reins-automation" }, headers: T });
    if (mak.status >= 400) die(`master api key create failed: ${mak.status} ${JSON.stringify(mak.json).slice(0, 300)}`);
    fs.masterApiKey = mak.json.key;
    ok("master API key created");
  } else ok("master API key present (state)");
  saveState(state);

  const M = { Authorization: "Api-Key " + fs.masterApiKey };

  // warehouses (Q6 recipe from docs/infra.md)
  for (const [label, envKey] of [["dev", dev.api_key], ["prod", prod.api_key]]) {
    const existing = (await http("GET", `${base}/api/v1/environments/${envKey}/warehouse-connections/`, { headers: M })).json;
    if (Array.isArray(existing) && existing.length) { ok(`warehouse already enabled (${label})`); continue; }
    const r = await http("POST", `${base}/api/v1/environments/${envKey}/warehouse-connections/`, {
      body: { warehouse_type: "postgres", config: { source: "flagsmith_database" } }, headers: M,
    });
    if (r.status >= 400) die(`warehouse enable (${label}) failed: ${r.status} ${JSON.stringify(r.json).slice(0, 300)}`);
    ok(`"Flagsmith database" warehouse enabled (${label})`);
  }

  // Feature Health webhook provider
  const providers = (await http("GET", `${base}/api/v1/projects/${proj.id}/feature-health/providers/`, { headers: M })).json;
  let provider = Array.isArray(providers) ? providers.find((p) => p.name === "Webhook") : null;
  if (!provider) {
    const r = await http("POST", `${base}/api/v1/projects/${proj.id}/feature-health/providers/`, { body: { name: "Webhook" }, headers: M });
    if (r.status >= 400) die(`feature health provider failed: ${r.status} ${JSON.stringify(r.json).slice(0, 300)}`);
    provider = r.json;
    ok("Feature Health Webhook provider created");
  } else ok("Feature Health provider exists");
  fs.featureHealthWebhookUrl = provider.webhook_url;
  saveState(state);

  // promote to superuser (needed for Django /admin only; tolerate failure)
  if (!fs.superuserPromoted) {
    const py = `from users.models import FFAdminUser; u=FFAdminUser.objects.get(email='${fs.adminEmail}'); u.is_superuser=True; u.is_staff=True; u.save(); print('PROMOTED', u.email)`;
    const b64 = Buffer.from(py, "utf8").toString("base64");
    const cmd = `python manage.py shell -c "import base64; exec(base64.b64decode('${b64}'))"`;
    const r = run("fly", ["ssh", "console", "-a", state.names.apps.flagsmith, "-C", cmd], { allowFail: true, quiet: true, timeoutMs: 240000 });
    if (r.status === 0 && r.out.includes("PROMOTED")) { fs.superuserPromoted = true; ok("admin promoted to Django superuser"); }
    else warn("superuser promotion failed (non-fatal; /admin panel only). Re-run to retry.");
    saveState(state);
  }
}

async function hardenSignup(state, args) {
  setSecrets(state.names.apps.flagsmith, { PREVENT_SIGNUP: "true" }, "hardening");
  await waitForHttp(`${state.flagsmith.url}/health/liveness/`, { label: "flagsmith health (post-restart)" });
}

// ---------------------------------------------------------------------------
// Step 5: control service
// ---------------------------------------------------------------------------

function renderControlToml(state, args, contextDir) {
  const tpl = readFileSync(join(REPO_ROOT, "deploy", "control", "fly.toml"), "utf8");
  const appName = state.names.apps.control;
  // dockerfile path is resolved by flyctl relative to the config file's directory;
  // the generated fly.toml lives at the root of the staged build context.
  const out = tpl
    .replace(`app = "reins-control"`, `app = "${appName}"`)
    .replaceAll("reins-flagsmith.fly.dev", `${state.names.apps.flagsmith}.fly.dev`)
    .replace(`FLAGSMITH_PROJECT_ID = "1"`, `FLAGSMITH_PROJECT_ID = "${state.flagsmith.projectId}"`)
    .replace(`dockerfile = "../../apps/control/Dockerfile"`, `dockerfile = "apps/control/Dockerfile"`)
    .replace(`primary_region = "sjc"`, `primary_region = "${args.region}"`);
  mkdirSync(contextDir, { recursive: true });
  const p = join(contextDir, "fly.toml");
  writeFileSync(p, out);
  return p;
}

/**
 * Stage a minimal build context for the control service. The repo's full context
 * (~205MB, pnpm junctions in node_modules) trips flyctl's Windows tar writer
 * ("archive/tar: unknown file mode ?rwxr-xr-x") and is slow to upload. The Dockerfile
 * only COPYs these paths, so we copy exactly them, excluding node_modules.
 */
function stageControlContext(state) {
  const contextDir = join(STATE_DIR, state.prefix, "control-context");
  if (existsSync(contextDir)) rmSync(contextDir, { recursive: true, force: true });
  mkdirSync(contextDir, { recursive: true });
  const filter = (src) => !src.split(/[\\/]/).includes("node_modules");
  for (const f of ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "tsconfig.base.json"]) {
    writeFileSync(join(contextDir, f), readFileSync(join(REPO_ROOT, f)));
  }
  cpSyncFiltered(join(REPO_ROOT, "packages", "sdk"), join(contextDir, "packages", "sdk"), filter);
  cpSyncFiltered(join(REPO_ROOT, "apps", "control"), join(contextDir, "apps", "control"), filter);
  return contextDir;
}

function cpSyncFiltered(src, dest, filter) {
  mkdirSync(dest, { recursive: true });
  for (const entry of readdirSync(src, { withFileTypes: true })) {
    const s = join(src, entry.name);
    const d = join(dest, entry.name);
    if (!filter(s)) continue;
    if (entry.isDirectory()) cpSyncFiltered(s, d, filter);
    else if (entry.isFile()) writeFileSync(d, readFileSync(s));
  }
}

function deployControl(state, args) {
  const app = state.names.apps.control;
  const c = state.control;
  c.adminToken = c.adminToken || rand.b64url(24);
  c.collectorKey = c.collectorKey || rand.b64url(24);
  saveState(state);
  setSecrets(app, {
    DATABASE_URL: dbUrl(state, "reins", "reins"),
    FLAGSMITH_ADMIN_API_KEY: state.flagsmith.masterApiKey,
    REINS_ENVIRONMENTS: `Development=${state.flagsmith.envDev.clientKey},Production=${state.flagsmith.envProd.clientKey}`,
    REINS_ADMIN_TOKEN: c.adminToken,
    REINS_COLLECTOR_KEY: c.collectorKey,
  }, "control");
  const contextDir = stageControlContext(state);
  const cfg = renderControlToml(state, args, contextDir);
  // build context = staged minimal context; remote builder only — no local Docker
  run("fly", ["deploy", ".", "-c", cfg, "--remote-only"], { cwd: contextDir, timeoutMs: 1200000 });
}

async function finalizeControl(state) {
  run("fly", ["scale", "count", "1", "-a", state.names.apps.control, "--yes"], { quiet: true });
  ok("control scaled to exactly 1 machine (guard loop)");
  await waitForHttp(`${state.control.url}/healthz`, { label: "control /healthz" });
}

// ---------------------------------------------------------------------------
// Step 6: optional Langfuse
// ---------------------------------------------------------------------------

function renderLangfuseTomls(state, args) {
  const dir = join(STATE_DIR, state.prefix, "langfuse");
  mkdirSync(dir, { recursive: true });
  const P = state.prefix;
  const subs = [
    ["reins-langfuse-clickhouse", `${P}-langfuse-clickhouse`],
    ["reins-langfuse-valkey", `${P}-langfuse-valkey`],
    ["reins-langfuse-worker", `${P}-langfuse-worker`],
    ["reins-langfuse-events", `${P}-langfuse-events`],
    ["reins-langfuse", `${P}-langfuse`],
    ["primary_region = \"sjc\"", `primary_region = "${args.region}"`],
  ];
  const redisAuth = state.langfuse.redisAuth;
  for (const comp of ["valkey", "clickhouse", "web", "worker"]) {
    const tpl = readFileSync(join(REPO_ROOT, "deploy", "langfuse", comp, "fly.toml"), "utf8");
    let out = tpl;
    for (const [from, to] of subs) {
      if (to === null) continue;
      out = from instanceof RegExp ? out.replace(from, to) : out.replaceAll(from, to);
    }
    if (comp === "valkey") out = out.replaceAll("539d30085d2cc5fd5e3a7631066cd274", redisAuth);
    writeFileSync(join(dir, `${comp}.fly.toml`), out);
  }
  return dir;
}

async function deployLangfuse(state, args) {
  const lf = state.langfuse;
  const N = state.names.apps;
  lf.redisAuth = lf.redisAuth || rand.hex(16);
  lf.clickhousePassword = lf.clickhousePassword || rand.hex(16);
  lf.salt = lf.salt || rand.hex(16);
  lf.encryptionKey = lf.encryptionKey || rand.hex(32);
  lf.nextauthSecret = lf.nextauthSecret || rand.hex(32);
  lf.adminEmail = lf.adminEmail || "admin@reins.dev";
  lf.adminPassword = lf.adminPassword || rand.b64url(18);
  lf.publicKey = lf.publicKey || `pk-lf-${rand.hex(16)}`;
  lf.secretKey = lf.secretKey || `sk-lf-${rand.hex(16)}`;
  lf.url = `https://${N.langfuseWeb}.fly.dev`;
  saveState(state);

  // valkey
  setSecrets(N.valkey, { REDIS_AUTH: lf.redisAuth }, "valkey");
  const cfgDir = renderLangfuseTomls(state, args);
  run("fly", ["deploy", "-c", join(cfgDir, "valkey.fly.toml")], { timeoutMs: 600000 });
  // clickhouse
  setSecrets(N.clickhouse, { CLICKHOUSE_PASSWORD: lf.clickhousePassword }, "clickhouse");
  run("fly", ["deploy", "-c", join(cfgDir, "clickhouse.fly.toml")], { timeoutMs: 600000 });
  // tigris bucket (attached to the worker app; creds printed to stdout)
  if (!lf.s3) {
    const { out } = run("fly", ["storage", "create", "-a", N.langfuseWorker, "-n", state.names.bucket, "--yes"]);
    const get = (k) => (out.match(new RegExp(`${k}:\\s*(\\S+)`)) || [])[1];
    const akid = get("AWS_ACCESS_KEY_ID"), sk = get("AWS_SECRET_ACCESS_KEY");
    const endpoint = get("AWS_ENDPOINT_URL_S3") || "https://fly.storage.tigris.dev";
    if (!akid || !sk) die(`could not parse Tigris credentials from output:\n${out.slice(-800)}`);
    lf.s3 = { accessKeyId: akid, secretAccessKey: sk, endpoint, bucket: state.names.bucket };
    saveState(state);
    ok(`tigris bucket ${state.names.bucket} ready`);
  }
  const s3Env = (which) => ({
    [`LANGFUSE_S3_${which}_UPLOAD_ACCESS_KEY_ID`]: lf.s3.accessKeyId,
    [`LANGFUSE_S3_${which}_UPLOAD_SECRET_ACCESS_KEY`]: lf.s3.secretAccessKey,
  });
  const sharedDbSecret = { DATABASE_URL: dbUrl(state, "langfuse", "langfuse") };
  const sharedSecrets = {
    SALT: lf.salt, ENCRYPTION_KEY: lf.encryptionKey, CLICKHOUSE_PASSWORD: lf.clickhousePassword,
    ...s3Env("EVENT"), ...s3Env("MEDIA"),
  };
  // web first (PG migrations + headless init), then worker (CH migrations)
  setSecrets(N.langfuseWeb, {
    ...sharedDbSecret, ...sharedSecrets,
    NEXTAUTH_SECRET: lf.nextauthSecret,
    LANGFUSE_INIT_PROJECT_PUBLIC_KEY: lf.publicKey,
    LANGFUSE_INIT_PROJECT_SECRET_KEY: lf.secretKey,
    LANGFUSE_INIT_USER_PASSWORD: lf.adminPassword,
  }, "langfuse web");
  run("fly", ["deploy", "-c", join(cfgDir, "web.fly.toml")], { timeoutMs: 900000 });
  setSecrets(N.langfuseWorker, { ...sharedDbSecret, ...sharedSecrets }, "langfuse worker");
  run("fly", ["deploy", "-c", join(cfgDir, "worker.fly.toml")], { timeoutMs: 900000 });
  run("fly", ["scale", "count", "1", "-a", N.langfuseWeb, "--yes"], { quiet: true });
  await waitForHttp(`${lf.url}/api/public/health`, { label: "langfuse /api/public/health" });
  ok("langfuse stack deployed");
}

// ---------------------------------------------------------------------------
// Step 7: env file + summary
// ---------------------------------------------------------------------------

function writeEnvFile(state) {
  const fs = state.flagsmith;
  const c = state.control;
  const cliKeyName = `FLAGSMITH_API_KEY_${state.names.apps.flagsmith.replaceAll("-", "__").replaceAll(".", "_")}_fly_dev`;
  const lines = [
    `# Reins self-hosted stack (${state.prefix}) — generated by scripts/deploy-fly.mjs`,
    `# Secrets: keep private. gitignored via .env.*`,
    "",
    "# --- Flagsmith ---",
    `FLAGSMITH_URL=${fs.url}`,
    `FLAGSMITH_API_URL=${fs.url}/api/v1/`,
    `FLAGSMITH_EVENTS_URL=${fs.url}/api/`,
    `FLAGSMITH_ADMIN_EMAIL=${fs.adminEmail}`,
    `FLAGSMITH_ADMIN_PASSWORD=${fs.adminPassword}`,
    `FLAGSMITH_ADMIN_API_KEY=${fs.masterApiKey}`,
    `FLAGSMITH_ORG_ID=${fs.orgId}`,
    `FLAGSMITH_PROJECT_ID=${fs.projectId}`,
    `FLAGSMITH_ENV_DEV_ID=${fs.envDev.id}`,
    `FLAGSMITH_ENV_DEV_CLIENT_KEY=${fs.envDev.clientKey}`,
    `FLAGSMITH_ENV_DEV_SERVER_KEY=${fs.serverKeys["reins-dev-server"]}`,
    `FLAGSMITH_ENV_PROD_ID=${fs.envProd.id}`,
    `FLAGSMITH_ENV_PROD_CLIENT_KEY=${fs.envProd.clientKey}`,
    `FLAGSMITH_ENV_PROD_SERVER_KEY=${fs.serverKeys["reins-prod-server"]}`,
    `${cliKeyName}=${fs.masterApiKey}`,
    "",
    "# --- Control service ---",
    `REINS_CONTROL_URL=${c.url}`,
    `REINS_COLLECTOR_URL=${c.url}`,
    `REINS_ADMIN_TOKEN=${c.adminToken}`,
    `REINS_COLLECTOR_KEY=${c.collectorKey}`,
    `REINS_DATABASE_URL=${dbUrl(state, "reins", "reins")}`,
  ];
  if (state.withLangfuse && state.langfuse.url) {
    const lf = state.langfuse;
    lines.push(
      "",
      "# --- Langfuse (self-hosted) ---",
      `LANGFUSE_BASE_URL=${lf.url}`,
      `LANGFUSE_PUBLIC_KEY=${lf.publicKey}`,
      `LANGFUSE_SECRET_KEY=${lf.secretKey}`,
      `LANGFUSE_ADMIN_EMAIL=${lf.adminEmail}`,
      `LANGFUSE_ADMIN_PASSWORD=${lf.adminPassword}`,
    );
  }
  const file = join(REPO_ROOT, `.env.${state.prefix}.local`);
  writeFileSync(file, lines.join("\n") + "\n");
  return file;
}

function printSummary(state, envFile) {
  const fs = state.flagsmith;
  const L = [];
  L.push("");
  L.push("════════════════════════════════════════════════════════════════");
  L.push(`  Reins self-hosted stack is LIVE  (prefix: ${state.prefix})`);
  L.push("════════════════════════════════════════════════════════════════");
  L.push(`  Flagsmith dashboard : ${fs.url}  (login: ${fs.adminEmail})`);
  L.push(`  Reins console/API   : ${state.control.url}`);
  if (state.langfuse.url) L.push(`  Langfuse            : ${state.langfuse.url}  (login: ${state.langfuse.adminEmail})`);
  L.push(`  Secrets file        : ${envFile}`);
  L.push("  (passwords and keys are only in the secrets file and Fly secrets — never printed)");
  L.push("");
  L.push("  Next:");
  L.push(`    1. pnpm --filter support-bot-example setup-flags   # create ai_support_bot (loads .env.local — point it at your shell env from the secrets file)`);
  L.push(`    2. pnpm --filter support-bot-example simulate -- --users 20 --rps 5 --minutes 2`);
  L.push(`    3. open ${state.control.url}`);
  L.push(`  Tear down: node scripts/deploy-fly.mjs --prefix ${state.prefix} --destroy`);
  L.push("");
  console.log(L.join("\n"));
}

// ---------------------------------------------------------------------------
// Destroy
// ---------------------------------------------------------------------------

async function destroy(state, args) {
  const p = state.prefix;
  const appNames = Object.values(state.apps);
  if (!appNames.length && !state.mpg) die("state file has no recorded resources; nothing to destroy.");
  console.log("\nThis will permanently destroy (recorded in state):");
  for (const a of appNames) console.log(`  - fly app ${a}`);
  if (state.langfuse.s3) console.log(`  - tigris bucket ${state.langfuse.s3.bucket}`);
  if (state.mpg) console.log(`  - mpg cluster ${state.mpg.name} (${state.mpg.id}) + ALL databases`);
  if (!args.yes) {
    process.stdout.write(`\nType the prefix "${p}" to confirm: `);
    const answer = await new Promise((res) => {
      let buf = "";
      process.stdin.on("data", (d) => { buf += d.toString(); if (buf.includes("\n")) res(buf.trim()); });
    });
    if (answer !== p) die("confirmation did not match; aborting.");
  }
  // safety net: every name must start with the prefix
  for (const a of appNames) if (!a.startsWith(`${p}-`)) die(`refusing to destroy "${a}": not prefixed with "${p}-"`);

  for (const a of appNames) {
    if (PROTECTED_APPS.has(a)) die(`refusing to destroy protected app "${a}"`);
    log(`destroying app ${a}`);
    run("fly", ["apps", "destroy", a, "--yes"], { allowFail: true });
  }
  if (state.langfuse.s3) {
    log(`destroying tigris bucket ${state.langfuse.s3.bucket}`);
    let r = run("fly", ["storage", "destroy", state.langfuse.s3.bucket, "--yes"], { allowFail: true, quiet: true });
    if (r.status !== 0) {
      r = run("fly", ["storage", "destroy", state.langfuse.s3.bucket, "-a", state.names.apps.langfuseWorker, "--yes"], { allowFail: true });
    }
  }
  if (state.mpg) {
    if (PROTECTED_MPG.has(state.mpg.id) || PROTECTED_MPG.has(state.mpg.name)) die(`refusing to destroy protected cluster ${state.mpg.id}`);
    log(`destroying mpg cluster ${state.mpg.name} (${state.mpg.id})`);
    run("fly", ["mpg", "destroy", state.mpg.id, "--yes"]);
  }
  // remove state + generated files
  const dir = join(STATE_DIR, p);
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  if (existsSync(statePath(p))) rmSync(statePath(p), { force: true });
  ok(`all resources for prefix "${p}" destroyed; state removed`);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const args = parseArgs(process.argv);
  const names = namesFor(args.prefix);
  const t0 = Date.now();

  if (args.destroy) {
    const state = loadState(args.prefix);
    if (!existsSync(statePath(args.prefix))) die(`no state file for prefix "${args.prefix}" — nothing was deployed by this script.`);
    state.names = names;
    await destroy(state, args);
    return;
  }

  console.log(`\nReins deploy: prefix=${args.prefix} region=${args.region} org=${args.org} langfuse=${args.withLangfuse ? "yes" : "no"}\n`);
  const { apps } = preflight(args);
  const state = loadState(args.prefix);
  state.names = names;
  state.withLangfuse = args.withLangfuse || !!state.withLangfuse;

  // app objects first (creation is fast and atomic-ish)
  const wantedApps = { flagsmith: names.apps.flagsmith, control: names.apps.control };
  if (state.withLangfuse) Object.assign(wantedApps, {
    langfuseWeb: names.apps.langfuseWeb, langfuseWorker: names.apps.langfuseWorker,
    clickhouse: names.apps.clickhouse, valkey: names.apps.valkey,
  });
  for (const [role, name] of Object.entries(wantedApps)) ensureApp(state, apps, args.org, name, role);

  // infra
  ensureMpg(state, args);

  // flagsmith
  const fsUrl = `https://${names.apps.flagsmith}.fly.dev`;
  if (!state.steps["flagsmith:deployed"]) {
    deployFlagsmith(state, args);
    state.flagsmith.url = fsUrl;
    state.steps["flagsmith:deployed"] = new Date().toISOString();
    saveState(state);
  } else { state.flagsmith.url = fsUrl; ok("flagsmith already deployed (state)"); }
  await waitForHttp(`${fsUrl}/health/liveness/`, { label: "flagsmith health" });

  await bootstrapFlagsmith(state);
  if (!state.steps["flagsmith:hardened"]) {
    await hardenSignup(state, args);
    state.steps["flagsmith:hardened"] = new Date().toISOString();
    saveState(state);
  }

  // control
  const cUrl = `https://${names.apps.control}.fly.dev`;
  state.control.url = cUrl;
  if (!state.steps["control:deployed"]) {
    deployControl(state, args);
    state.steps["control:deployed"] = new Date().toISOString();
    saveState(state);
  } else ok("control already deployed (state)");
  await finalizeControl(state);

  // langfuse
  if (state.withLangfuse && !state.steps["langfuse:deployed"]) {
    await deployLangfuse(state, args);
    state.steps["langfuse:deployed"] = new Date().toISOString();
    saveState(state);
  }

  const envFile = writeEnvFile(state);
  saveState(state);
  printSummary(state, envFile);
  ok(`total wall time: ${Math.round((Date.now() - t0) / 1000)}s`);
}

main().catch((e) => { console.error(`\x1b[31m✗ ${e.message || e}\x1b[0m`); process.exit(1); });
