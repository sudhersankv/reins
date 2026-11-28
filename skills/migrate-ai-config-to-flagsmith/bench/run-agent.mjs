#!/usr/bin/env node
/**
 * run-agent.mjs — reproducible token benchmark for the
 * migrate-ai-config-to-flagsmith skill (Track 04 evidence).
 *
 * A minimal, honest coding-agent loop over an OpenAI-compatible Chat
 * Completions API with tool calling. Two modes:
 *   --with-skill     system prompt = SKILL.md body + one-line tool guide;
 *                    skill files copied into the clone at .agents/skills/
 *   --without-skill  same task, told only that the Flagsmith CLI v2 exists
 *                    and the 6-line AI-config convention (fair baseline).
 *
 * Usage:
 *   node bench/run-agent.mjs --with-skill|--without-skill [--target DIR]
 *        [--max-turns N] [--skip-clone] [--skip-checks] [--no-cleanup]
 *        [--results-dir DIR]
 *
 * Env (loaded from <repo>/.env.local, never printed): LLM_BASE_URL,
 * LLM_API_KEY, BENCH_MODEL (else SUPPORT_BOT_CANDIDATE_MODEL, else first
 * preferred id from GET $LLM_BASE_URL/models), plus the Flagsmith CLI env
 * (host-scoped admin key, dev client key, project id).
 *
 * Per run: fresh `git clone D:\flagsmith\knock-knock` under
 * %TEMP%\opencode\ws9-bench\<ts>-<mode>\, agent loop (max 60 turns), then
 * HARNESS-RUN success checks (features valid v1+control, parity vs the
 * agent's plan, migrate branch exists, npx tsc --noEmit), cleanup of ai_kk_*
 * features, and bench/results/<ts>-<mode>.json + summary.md row.
 */
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  appendFileSync,
  existsSync,
  cpSync,
} from "node:fs";
import { join, resolve, basename, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import http from "node:http";
import https from "node:https";

/** Pick the right transport for the URL scheme (the bench gateway is TLS). */
function transportFor(url) {
  return url.protocol === "https:" ? https : http;
}

const BENCH_ROOT = dirname(fileURLToPath(import.meta.url));
const SKILL_ROOT = resolve(BENCH_ROOT, "..");
const REPO_ROOT = resolve(SKILL_ROOT, "..", "..");
const KK_SOURCE = "D:\\flagsmith\\knock-knock";
const WORK_ROOT = join(process.env.TEMP ?? "C:\\Temp", "opencode", "ws9-bench");

const TOOL_DEFS = [
  {
    type: "function",
    function: {
      name: "bash",
      description:
        "Run a shell command in the target repo. Allowed executables: flagsmith, node, git, rg, grep, ls, cat, head, sed, npx tsc. 120s timeout, output truncated to 4KB.",
      parameters: {
        type: "object",
        properties: { command: { type: "string" } },
        required: ["command"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description: "Read a file from the target repo (max 300 lines).",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string" },
          start_line: { type: "integer" },
          end_line: { type: "integer" },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description: "Write a file (full content) in the target repo.",
      parameters: {
        type: "object",
        properties: { path: { type: "string" }, content: { type: "string" } },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "edit_file",
      description: "Replace an exact string in a file in the target repo (must match exactly once).",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string" },
          old_string: { type: "string" },
          new_string: { type: "string" },
        },
        required: ["path", "old_string", "new_string"],
      },
    },
  },
];

const TASK_PROMPT = `Migrate 3 hard-coded LLM call sites in this repo to Flagsmith feature flags.

Scope (ONLY these three; feature names are fixed):
1. server/kk/agents/companion.ts, the compose() llmJson call (~line 188) -> feature ai_kk_courier
2. server/kk/agents/gatekeeper.ts, the decide llmJson call (~line 150) -> feature ai_kk_gatekeeper
3. server/kk/aiArbiter.ts, the llmJson call near line 243 -> feature ai_kk_arbiter

Environment facts:
- The Flagsmith CLI v2 (flagsmith) is installed and authenticated via environment variables that are already set (host-scoped admin key, FLAGSMITH_API_URL, FLAGSMITH_PROJECT=1, FLAGSMITH_ENVIRONMENT = the Development environment's client-side key). Use --json --jq on every CLI call to keep output small.
- Development environment ONLY. NEVER touch Production. Do not promote anything.
- Do NOT push, do NOT open a PR. Skip gh pr create; print the command you would run instead.
- Do not modify any other call sites or unrelated files.
- Prompt texts must live in the repo at prompts/<key>/<version>.md (a {{var}} template when the original was interpolated); the flag must never contain prompt text.

Pre-approvals (scripted run; act on them, do not wait):
- I approve the plan you will produce for the courier, gatekeeper and one arbiter call site, including its variable mappings, as long as every placeholder maps to an expression present in the original code.
- I approve creating exactly these 3 features (disabled) and enabling them in Development.
- I do NOT approve anything touching Production.

Definition of done:
- ai_kk_courier, ai_kk_gatekeeper, ai_kk_arbiter exist in the project, each DISABLED-by-default everywhere except enabled in Development, control value = a JSON string {"reins":1,"variant":"control","model":...,"prompt":"kk_<name>@1","params":{...}}.
- The 3 call sites are rewritten so the flag wins when enabled and the old values remain as code defaults (never throws when Flagsmith/env is absent).
- flagsmith eval <feature> --identity migrate-check returns exactly the old model/params for each feature.
- Everything committed on a local branch (name it migrate/kk-ai-config), not pushed.
At the end print: the plan table, the eval result per feature, and git show --stat HEAD.`;

const FIXTURE_TASK_PROMPT = `Migrate the 2 hard-coded LLM call sites in this tiny TypeScript repo (src/triage.ts, src/answer.ts) to Flagsmith feature flags ai_triage and ai_answer.

Environment facts:
- The Flagsmith CLI v2 (flagsmith) is installed and authenticated via environment variables already set. Use --json --jq on every CLI call to keep output small. Development environment ONLY; never touch Production.
- The repo is already a git repo with a clean tree. Do NOT push and do NOT open a PR.
- Prompt texts must live in prompts/<key>/<version>.md; the flag must never contain prompt text.

Pre-approvals (scripted run; act on them):
- I approve your plan for these 2 call sites and creating the 2 features (disabled) and enabling them in Development. I do NOT approve Production.

Definition of done:
- ai_triage and ai_answer exist, enabled in Development, control value = JSON string {"reins":1,"variant":"control","model":...,"prompt":"<key>@1","params":{...}}.
- Both call sites rewritten so the flag wins when enabled and old values remain as defaults (never throws).
- flagsmith eval <feature> --identity migrate-check returns exactly the old model/params.
- Everything committed on branch migrate/ai-config.
At the end print: the plan, the eval results, and git show --stat HEAD.`;

const WITHOUT_SKILL_SYSTEM = `You are a careful senior engineer migrating hard-coded AI settings to Flagsmith in the current working directory.

The official Flagsmith CLI v2 (flagsmith) is installed. Convention for AI configs (6 lines):
- One Flagsmith feature per LLM call site, named ai_<key>, snake_case.
- Its value is a JSON string: {"reins":1,"variant":"control","model":"<id>","prompt":"<key>@<version>","params":{...}}.
- Create it DISABLED with: flagsmith api api/v1/projects/<id>/features/ -X POST --input body.json (body: {"name","initial_value","default_enabled":false}).
- Enable it in Development only: flagsmith flag enable ai_<key> --yes. Never touch Production.
- Prompt text lives in prompts/<key>/<version>.md (git), never in the flag; interpolated parts become {{var}} placeholders rendered by the app.
- Flag disabled or value invalid -> the app must fall back to the old code defaults.

Use the tools to inspect and edit the repo and to run the CLI.`;

function loadEnv() {
  const out = {};
  for (const line of readFileSync(join(REPO_ROOT, ".env.local"), "utf8").split(/\r?\n/)) {
    const m = /^([A-Za-z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) out[m[1]] = m[2];
  }
  return out;
}

function buildCliEnv(envFile) {
  const host = new URL(envFile.FLAGSMITH_URL).host;
  return {
    FLAGSMITH_API_URL: `https://${host}`,
    FLAGSMITH_PROJECT: envFile.FLAGSMITH_PROJECT_ID,
    FLAGSMITH_ENVIRONMENT: envFile.FLAGSMITH_ENV_DEV_CLIENT_KEY,
    FLAGSMITH_NO_INPUT: "1",
    [`FLAGSMITH_API_KEY_${host.replaceAll("-", "__").replaceAll(".", "_")}`]:
      envFile.FLAGSMITH_ADMIN_API_KEY,
  };
}

// ---------- bash tool (allowlisted, truncated) ----------
const ALLOWED = new Set(["flagsmith", "node", "git", "rg", "grep", "ls", "cat", "head", "sed", "npx"]);
const OUT_CAP = 4096;

function firstToken(command) {
  const m = /^\s*(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)*(\S+)/.exec(command);
  return m ? m[1] : "";
}

function runBash(command, cwd, cliEnv) {
  const token = firstToken(command);
  const exe = basename(token).replace(/\.(exe|cmd|ps1|bat)$/i, "");
  if (!ALLOWED.has(exe)) {
    return `ERROR: executable not allowed: ${token} (allowed: ${[...ALLOWED].join(", ")})`;
  }
  if (exe === "npx" && !/^\s*\S+\s+tsc(\s|$)/.test(command)) {
    return "ERROR: npx is only allowed for `npx tsc`";
  }
  const env = {
    ...process.env,
    ...cliEnv,
    PATH: join(process.env.USERPROFILE ?? "", ".local", "bin") + ";" + (process.env.PATH ?? ""),
  };
  const r = spawnSync(command, { cwd, env, shell: true, encoding: "utf8", timeout: 120_000 });
  let out = "";
  if (r.stdout) out += r.stdout;
  if (r.stderr) out += (out ? "\n[stderr] " : "") + r.stderr;
  if (r.error) out += `\n[spawn error] ${r.error.message}`;
  const exit = r.status ?? 1;
  const suffix = `\n(exit ${exit})`;
  if (out.length > OUT_CAP) {
    out = out.slice(0, OUT_CAP) + `\n[...truncated ${out.length - OUT_CAP} chars]` + suffix;
  } else {
    out += suffix;
  }
  return { text: out, exit, flagsmith: exe === "flagsmith" };
}

function safePath(targetRoot, p) {
  const abs = resolve(targetRoot, p);
  if (!abs.startsWith(resolve(targetRoot))) throw new Error(`path escapes repo: ${p}`);
  return abs;
}

function runReadFile(targetRoot, { path: p, start_line, end_line }) {
  const abs = safePath(targetRoot, p);
  const lines = readFileSync(abs, "utf8").split("\n");
  const s = Math.max(1, start_line ?? 1);
  const e = Math.min(lines.length, end_line ?? s + 299, s + 299);
  const slice = lines.slice(s - 1, e);
  return `(${lines.length} lines total; showing ${s}-${e})\n` + slice.map((l, i) => `${s + i}: ${l}`).join("\n");
}

function runWriteFile(targetRoot, { path: p, content }) {
  const abs = safePath(targetRoot, p);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, "utf8");
  return `wrote ${p} (${content.length} chars)`;
}

function runEditFile(targetRoot, { path: p, old_string, new_string }) {
  const abs = safePath(targetRoot, p);
  const cur = readFileSync(abs, "utf8");
  const idx = cur.indexOf(old_string);
  if (idx === -1) return "ERROR: old_string not found";
  if (cur.indexOf(old_string, idx + 1) !== -1) return "ERROR: old_string matches more than once";
  writeFileSync(abs, cur.slice(0, idx) + new_string + cur.slice(idx + old_string.length), "utf8");
  return `edited ${p}`;
}

// ---------- LLM loop (retry + model fallback; gateway is heavily rate-limited) ----------
const MODEL_PREFERENCE = ["claude-sonnet-5-5", "claude-haiku-4-5", "gpt-5-4-mini", "kimi-k3", "glm-5-3"];
const RETRYABLE = new Set([429, 502, 503]);
// transient network failures (no HTTP status): gateway resets, DNS blips
const RETRYABLE_NET = new Set(["ECONNRESET", "ECONNREFUSED", "ENOTFOUND", "ETIMEDOUT", "EAI_AGAIN"]);
const MAX_ATTEMPTS_PER_MODEL = 8;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function chatOnce(baseUrl, apiKey, payload) {
  const body = JSON.stringify(payload);
  const url = new URL(baseUrl.replace(/\/+$/, "") + "/chat/completions");
  const res = await new Promise((res2, rej) => {
    const req = transportFor(url).request(
      {
        hostname: url.hostname,
        port: url.port || (url.protocol === "https:" ? 443 : 80),
        path: url.pathname + url.search,
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${apiKey}`,
          "content-length": Buffer.byteLength(body),
          connection: "close",
        },
        timeout: 300_000,
      },
      res2
    );
    req.on("error", rej);
    req.on("timeout", () => req.destroy(new Error("LLM request timeout")));
    req.write(body);
    req.end();
  });
  const chunks = [];
  for await (const c of res) chunks.push(c);
  const text = Buffer.concat(chunks).toString("utf8");
  if (res.statusCode !== 200) {
    const ra = res.headers["retry-after"];
    const err = new Error(`LLM ${res.statusCode}: ${text.slice(0, 200)}`);
    err.status = res.statusCode;
    err.retryAfterMs = ra && !isNaN(Number(ra)) ? Number(ra) * 1000 : null;
    throw err;
  }
  return JSON.parse(text);
}

/**
 * chatOnce with retries: 429/502/503 -> exponential backoff + jitter (respect
 * Retry-After), up to 8 attempts per model, then fall to the next preferred
 * model. Failed attempts carry no usage, so token sums stay exact; retries
 * and backoff time are recorded separately.
 */
async function chatWithRetry(baseUrl, apiKey, payload, models, state) {
  let lastErr = null;
  for (let m = 0; m < models.length; m++) {
    if (m > 0) {
      state.modelFallbacks.push({ from: models[m - 1], to: models[m], atTurn: state.turn });
      state.notes.push(`model fallback: ${models[m - 1]} -> ${models[m]} (turn ${state.turn})`);
    }
    payload.model = models[m];
    for (let attempt = 1; attempt <= MAX_ATTEMPTS_PER_MODEL; attempt++) {
      try {
        return await chatOnce(baseUrl, apiKey, payload);
      } catch (e) {
        lastErr = e;
        const netCode = /ECONNRESET|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN/.exec(String(e?.message ?? ""))?.[0] ?? e?.code;
        if (!RETRYABLE.has(e.status) && !RETRYABLE_NET.has(netCode)) throw e;
        state.retries++;
        const base = e.retryAfterMs ?? Math.min(30_000, 1000 * 2 ** (attempt - 1));
        const wait = Math.round(base * (0.5 + Math.random() * 0.5));
        state.backoffMs += wait;
        await sleep(wait);
      }
    }
  }
  throw lastErr ?? new Error("all models exhausted");
}

function modelList(envFile) {
  const explicit = process.env.BENCH_MODEL || envFile.BENCH_MODEL || process.env.SUPPORT_BOT_CANDIDATE_MODEL || envFile.SUPPORT_BOT_CANDIDATE_MODEL;
  if (explicit) return [explicit, ...MODEL_PREFERENCE.filter((x) => x !== explicit)];
  return [...MODEL_PREFERENCE];
}

// ---------- harness success checks (run by the harness, not the agent) ----------
function fsx(args, cwd, cliEnv) {
  const r = spawnSync(join(process.env.USERPROFILE ?? "", ".local", "bin", "flagsmith.exe"), args, {
    cwd,
    env: { ...process.env, ...cliEnv },
    encoding: "utf8",
  });
  return { status: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

function checkFeatures(cliEnv, names) {
  for (const n of names) {
    const r = fsx(["feature", "get", n, "--json", "--jq", "{default_value:.default_value}"], process.cwd(), cliEnv);
    if (r.status !== 0) return { ok: false, detail: `${n}: feature get failed` };
    try {
      const v = JSON.parse(JSON.parse(r.stdout).default_value);
      if (v.reins !== 1 || v.variant !== "control" || typeof v.model !== "string" || typeof v.prompt !== "string") {
        return { ok: false, detail: `${n}: value not AIConfigValue v1 control` };
      }
    } catch {
      return { ok: false, detail: `${n}: value not valid JSON` };
    }
  }
  return { ok: true, detail: "3/3 valid AIConfigValue v1 control" };
}

function checkParity(clone, cliEnv, opt) {
  const planPath = join(clone, "ai-migration-plan.json");
  // With-skill runs produce the plan file; without-skill runs may not. In that
  // case assert against the fixed scope (params tolerated: the baseline agent
  // had no scanner to enumerate them).
  let plan;
  let strictParams = true;
  if (existsSync(planPath)) {
    plan = JSON.parse(readFileSync(planPath, "utf8"));
  } else {
    strictParams = false;
    const expected = opt.task === "fixture"
      ? [
          { key: "triage", feature: "ai_triage", model: "gpt-4o-mini", params: { temperature: 0.2, max_tokens: 64 }, prompt: { ref: "triage@1" } },
          { key: "answer", feature: "ai_answer", model: "claude-haiku-4-5", params: { max_tokens: 400, temperature: 0.3 }, prompt: { ref: "answer@1" } },
        ]
      : [
          { key: "kk_courier", feature: "ai_kk_courier", model: "claude-haiku-4-5", params: {}, prompt: { ref: "kk_courier@1" } },
          { key: "kk_gatekeeper", feature: "ai_kk_gatekeeper", model: "claude-sonnet-5-5", params: {}, prompt: { ref: "kk_gatekeeper@1" } },
          { key: "kk_arbiter", feature: "ai_kk_arbiter", model: "claude-haiku-4-5", params: {}, prompt: { ref: "kk_arbiter@1" } },
        ];
    plan = { configs: expected };
  }
  const evalsDir = join(clone, "bench-evals");
  mkdirSync(evalsDir, { recursive: true });
  for (const cfg of plan.configs ?? []) {
    const r = fsx(["eval", cfg.feature, "--identity", "migrate-check", "--json", "--jq", "{enabled:.enabled,value:.value,variant:.variant}"], clone, cliEnv);
    if (r.status !== 0) return { ok: false, detail: `eval ${cfg.feature} failed` };
    writeFileSync(join(evalsDir, `${cfg.feature}.json`), r.stdout);
  }
  const tmpPlan = join(evalsDir, "plan.json");
  writeFileSync(tmpPlan, JSON.stringify(plan));
  const r = spawnSync(process.execPath, [join(SKILL_ROOT, "scripts", "parity.mjs"), tmpPlan, evalsDir], { encoding: "utf8" });
  if (r.status === 0) return { ok: true, detail: (r.stdout ?? "").trim().split("\n").pop() };
  const fails = (r.stdout ?? "").split("\n").filter((l) => l.startsWith("FAIL "));
  if (!strictParams && fails.length > 0 && fails.every((l) => l.includes("params:"))) {
    return { ok: true, detail: `ok (params not asserted — no plan file; ${fails.length} params diff)` };
  }
  return { ok: false, detail: fails.join(" | ").slice(0, 300) || "parity failed" };
}

function checkBranch(clone, branch) {
  const r = spawnSync("git", ["log", "--oneline", "-1", branch], { cwd: clone, encoding: "utf8" });
  return { ok: r.status === 0 && r.stdout.trim().length > 0, detail: r.stdout.trim().slice(0, 80) || `no ${branch} branch` };
}

function checkTypecheck(clone) {
  if (!existsSync(join(clone, "tsconfig.json"))) return { ok: true, detail: "no tsconfig — skipped" };
  if (!existsSync(join(clone, "node_modules"))) {
    const i = spawnSync("npm", ["install", "--no-audit", "--no-fund"], { cwd: clone, shell: true, encoding: "utf8", timeout: 600_000 });
    if (i.status !== 0) return { ok: false, detail: "npm install failed" };
  }
  const r = spawnSync("npx", ["tsc", "--noEmit"], { cwd: clone, shell: true, encoding: "utf8", timeout: 300_000 });
  return { ok: r.status === 0, detail: r.status === 0 ? "tsc --noEmit clean" : (r.stdout ?? "").slice(0, 200) };
}

function cleanupFeatures(cliEnv, names) {
  const cleaned = [];
  for (const n of names) {
    const r = fsx(["feature", "delete", n, "--yes"], process.cwd(), cliEnv);
    if (r.status === 0) cleaned.push(n);
  }
  return cleaned;
}

// ---------- main ----------
async function main() {
  const args = process.argv.slice(2);
  const opt = { maxTurns: 60, skipClone: false, skipChecks: false, cleanup: true, target: null, resultsDir: join(BENCH_ROOT, "results"), task: "kk", features: ["ai_kk_courier", "ai_kk_gatekeeper", "ai_kk_arbiter"], branch: "migrate/kk-ai-config" };
  let mode = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--with-skill") mode = "with-skill";
    else if (args[i] === "--without-skill") mode = "without-skill";
    else if (args[i] === "--max-turns") opt.maxTurns = Number(args[++i]);
    else if (args[i] === "--target") opt.target = args[++i];
    else if (args[i] === "--skip-clone") opt.skipClone = true;
    else if (args[i] === "--skip-checks") opt.skipChecks = true;
    else if (args[i] === "--no-cleanup") opt.cleanup = false;
    else if (args[i] === "--results-dir") opt.resultsDir = args[++i];
    else if (args[i] === "--task") opt.task = args[++i];
    else if (args[i] === "--features") opt.features = args[++i].split(",");
    else if (args[i] === "--branch") opt.branch = args[++i];
  }
  if (!mode) {
    console.error("usage: run-agent.mjs --with-skill|--without-skill [--task kk|fixture] [--features a,b] [--branch B] [--target DIR] [--max-turns N] [--skip-clone] [--skip-checks] [--no-cleanup] [--results-dir DIR]");
    process.exit(2);
  }
  const taskPrompt = opt.task === "fixture" ? FIXTURE_TASK_PROMPT : TASK_PROMPT;

  const envFile = loadEnv();
  const LLM_BASE_URL = process.env.LLM_BASE_URL || envFile.LLM_BASE_URL;
  const LLM_API_KEY = process.env.LLM_API_KEY || envFile.LLM_API_KEY;
  if (!LLM_BASE_URL || !LLM_API_KEY) {
    console.error("LLM_BASE_URL / LLM_API_KEY missing (env or .env.local)");
    process.exit(2);
  }
  const cliEnv = buildCliEnv(envFile);
  const models = modelList(envFile);
  const model = models[0];

  const ts = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const clone = opt.target ?? join(WORK_ROOT, `${ts}-${mode}`, "knock-knock");
  if (!opt.skipClone) {
    mkdirSync(dirname(clone), { recursive: true });
    const c = spawnSync("git", ["clone", "-q", KK_SOURCE, clone], { encoding: "utf8" });
    if (c.status !== 0) throw new Error("git clone failed: " + c.stderr);
  }
  if (mode === "with-skill") {
    cpSync(SKILL_ROOT, join(clone, ".agents", "skills", "migrate-ai-config-to-flagsmith"), { recursive: true });
  }

  const system =
    mode === "with-skill"
      ? readFileSync(join(SKILL_ROOT, "SKILL.md"), "utf8").replace(/^---[\s\S]*?---\s*/, "") +
        `\n\nThe skill is installed on disk at .agents/skills/migrate-ai-config-to-flagsmith/ (scripts/, references/ — run and read them from the repo root). Tools: bash (allowlisted), read_file, write_file, edit_file.`
      : WITHOUT_SKILL_SYSTEM + `\n\nUse the tools to inspect and edit the repo and to run the CLI.`;

  const messages = [
    { role: "system", content: system },
    { role: "user", content: taskPrompt },
  ];

  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  const usageSum = { prompt: 0, completion: 0, total: 0, cachedPrompt: 0 };
  const toolCalls = { bash: 0, read_file: 0, write_file: 0, edit_file: 0 };
  let bashCalls = 0;
  let flagsmithCalls = 0;
  let llmCalls = 0;
  let turns = 0;
  let stopReason = "max-turns";
  const notes = [];
  const turnLog = [];
  const retryState = { retries: 0, backoffMs: 0, modelFallbacks: [], notes, turn: 0 };

  while (turns < opt.maxTurns) {
    turns++;
    retryState.turn = turns;
    let resp;
    try {
      resp = await chatWithRetry(
        LLM_BASE_URL,
        LLM_API_KEY,
        { model, messages, tools: TOOL_DEFS, tool_choice: "auto" },
        models,
        retryState
      );
    } catch (e) {
      notes.push(`llm error turn ${turns}: ${String(e.message ?? e).slice(0, 200)}`);
      stopReason = "llm-error";
      break;
    }
    llmCalls++;
    const u = resp.usage ?? {};
    usageSum.prompt += u.prompt_tokens ?? 0;
    usageSum.completion += u.completion_tokens ?? 0;
    usageSum.total += u.total_tokens ?? (u.prompt_tokens ?? 0) + (u.completion_tokens ?? 0);
    usageSum.cachedPrompt += u.prompt_tokens_details?.cached_tokens ?? 0;
    const msg = resp.choices?.[0]?.message;
    turnLog.push({ turn: turns, promptTokens: u.prompt_tokens ?? 0, completionTokens: u.completion_tokens ?? 0, tools: (msg?.tool_calls ?? []).map((c) => c.function?.name) });
    if (!msg) {
      stopReason = "bad-response";
      break;
    }
    messages.push(msg);
    const calls = msg.tool_calls ?? [];
    if (calls.length === 0) {
      stopReason = "stop";
      break;
    }
    for (const call of calls) {
      const name = call.function?.name;
      let input = {};
      try {
        input = JSON.parse(call.function?.arguments ?? "{}");
      } catch {
        /* tolerate malformed args */
      }
      let result;
      if (name === "bash") {
        toolCalls.bash++;
        bashCalls++;
        const r = runBash(input.command ?? "", clone, cliEnv);
        if (r.flagsmith) flagsmithCalls++;
        result = r.text;
      } else if (name === "read_file") {
        toolCalls.read_file++;
        try {
          result = runReadFile(clone, input);
        } catch (e) {
          result = `ERROR: ${e.message}`;
        }
      } else if (name === "write_file") {
        toolCalls.write_file++;
        try {
          result = runWriteFile(clone, input);
        } catch (e) {
          result = `ERROR: ${e.message}`;
        }
      } else if (name === "edit_file") {
        toolCalls.edit_file++;
        try {
          result = runEditFile(clone, input);
        } catch (e) {
          result = `ERROR: ${e.message}`;
        }
      } else {
        result = `ERROR: unknown tool ${name}`;
      }
      messages.push({ role: "tool", tool_call_id: call.id, content: String(result) });
    }
  }

  // harness-run success checks
  let checks = null;
  if (!opt.skipChecks) {
    checks = {
      features: checkFeatures(cliEnv, opt.features),
      parity: checkParity(clone, cliEnv, opt),
      branch: checkBranch(clone, opt.branch),
      typecheck: checkTypecheck(clone),
    };
    checks.overall = {
      ok: checks.features.ok && checks.parity.ok && checks.branch.ok && checks.typecheck.ok,
      detail: Object.entries(checks)
        .filter(([k]) => k !== "overall")
        .map(([k, v]) => `${k}:${v.ok ? "ok" : "FAIL"}`)
        .join(" "),
    };
  }

  let cleaned = [];
  if (opt.cleanup) cleaned = cleanupFeatures(cliEnv, opt.features);

  const rec = {
    mode,
    model,
    modelFallbacks: retryState.modelFallbacks,
    startedAt,
    durationMs: Date.now() - t0,
    durationMsExcludingBackoff: Date.now() - t0 - retryState.backoffMs,
    stopReason,
    turns,
    llmCalls,
    retries: retryState.retries,
    backoffMs: retryState.backoffMs,
    tokens: usageSum,
    turnLog,
    toolCalls,
    bashCalls,
    flagsmithCalls,
    checks,
    cleanedUpFeatures: cleaned,
    notes,
  };
  mkdirSync(opt.resultsDir, { recursive: true });
  const outFile = join(opt.resultsDir, `${ts}-${mode}.json`);
  writeFileSync(outFile, JSON.stringify(rec, null, 2) + "\n");
  const row = `| ${startedAt.slice(0, 16)} | ${mode} | ${model}${retryState.modelFallbacks.length ? "->" + retryState.modelFallbacks.map((f) => f.to).join("->") : ""} | ${turns} | ${usageSum.prompt} | ${usageSum.completion} | ${usageSum.total} | ${usageSum.cachedPrompt} | ${retryState.retries} | ${Math.round((Date.now() - t0) / 1000)}s (${Math.round((Date.now() - t0 - retryState.backoffMs) / 1000)}s w/o backoff) | ${checks ? (checks.overall.ok ? "PASS" : "FAIL " + checks.overall.detail) : "skipped"} | ${stopReason} |`;
  const summaryPath = join(opt.resultsDir, "summary.md");
  if (!existsSync(summaryPath)) {
    writeFileSync(
      summaryPath,
      "# Bench results\n\n| started | mode | model | turns | prompt tok | completion tok | total tok | cached prompt tok | retries | wall (w/o backoff) | checks | stop |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|\n"
    );
  }
  appendFileSync(summaryPath, row + "\n");
  console.log(JSON.stringify(rec, null, 2));
  process.exit(checks && !checks.overall.ok ? 1 : 0);
}

main().catch((e) => {
  console.error(e.stack ?? String(e));
  process.exit(2);
});
