import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";
import { mkdtempSync, cpSync, readFileSync, existsSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";

const skillRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const inventory = join(skillRoot, "scripts", "inventory.mjs");
const fixture = join(skillRoot, "examples", "fixture-agent");

function run(args, opts = {}) {
  const r = spawnSync(process.execPath, [inventory, ...args], {
    encoding: "utf8",
    ...opts,
  });
  assert.equal(r.status, 0, `inventory exited ${r.status}: ${r.stderr}`);
  return r;
}

test("inventory finds exactly the fixture's two configs, nothing skipped", () => {
  const r = run([fixture]);
  const plan = JSON.parse(r.stdout);

  assert.equal(plan.configs.length, 2, r.stdout);
  assert.deepEqual(plan.skipped, []);
  const byKey = Object.fromEntries(plan.configs.map((c) => [c.key, c]));
  assert.deepEqual(Object.keys(byKey).sort(), ["answer", "triage"]);

  const triage = byKey.triage;
  assert.equal(triage.feature, "ai_triage");
  assert.equal(triage.file, "src/triage.ts");
  assert.equal(triage.model, "gpt-4o-mini");
  assert.equal(triage.params.temperature, 0.2);
  assert.equal(triage.params.max_tokens, 64);
  assert.equal(triage.prompt.ref, "triage@1");
  assert.ok(triage.prompt.chars > 120);
  assert.match(triage.prompt.sha256_8, /^[0-9a-f]{8}$/);
  assert.ok(!("interpolated" in triage.prompt));

  const answer = byKey.answer;
  assert.equal(answer.feature, "ai_answer");
  assert.equal(answer.model, "claude-haiku-4-5");
  assert.equal(answer.params.temperature, 0.3);
  assert.equal(answer.params.max_tokens, 400);
  assert.equal(answer.prompt.ref, "answer@1");

  // token efficiency: prompt text must never appear in the output
  assert.ok(!r.stdout.includes("Classify the inbound"));
  assert.ok(!r.stdout.includes("careful support agent"));
});

test("--write extracts prompts to prompts/<key>/<version>.md and bumps versions", () => {
  const tmp = mkdtempSync(join(tmpdir(), "ai-inv-"));
  cpSync(fixture, join(tmp, "agent"), { recursive: true });

  const first = JSON.parse(run([join(tmp, "agent"), "--write"]).stdout);
  for (const cfg of first.configs) {
    const p = join(tmp, "agent", "prompts", cfg.key, "1.md");
    assert.ok(existsSync(p), `missing ${p}`);
    const text = readFileSync(p, "utf8");
    const sha = createHash("sha256").update(text, "utf8").digest("hex").slice(0, 8);
    assert.equal(sha, cfg.prompt.sha256_8);
    assert.equal(text.length, cfg.prompt.chars);
  }

  // second run must not overwrite v1: refs move to @2
  const second = JSON.parse(run([join(tmp, "agent"), "--write"]).stdout);
  for (const cfg of second.configs) {
    assert.equal(cfg.prompt.ref, `${cfg.key}@2`);
    assert.ok(existsSync(join(tmp, "agent", "prompts", cfg.key, "2.md")));
  }
});

test("--out writes the plan as UTF-8 without BOM (PowerShell-safe)", () => {
  const tmp = mkdtempSync(join(tmpdir(), "ai-inv-out-"));
  const outFile = join(tmp, "plan.json");
  const r = run([fixture, "--out", outFile]);
  assert.equal(r.stdout, "", "--out must not dump the plan to stdout");
  const raw = readFileSync(outFile);
  assert.notEqual(raw[0], 0xef, "no UTF-8 BOM");
  assert.notEqual(raw[0], 0xff, "no UTF-16 BOM");
  const plan = JSON.parse(raw.toString("utf8"));
  assert.equal(plan.configs.length, 2);
});

test("tricky cases: false-positive guard, interpolation, f-strings, env default, multi-site, skipped", () => {
  const tmp = mkdtempSync(join(tmpdir(), "ai-inv-tricky-"));
  const src = join(tmp, "src");
  mkdirSync(src, { recursive: true });

  // (a) false positive guard: const REGION = "o3" is not a model
  writeFileSync(join(src, "regions.ts"), `export const REGION = "o3";\nexport const OTHER = "eu-west-1";\n`);

  // (b) interpolated template-literal prompt
  writeFileSync(
    join(src, "agent.ts"),
    `import OpenAI from "openai";
const openai = new OpenAI();
const SYSTEM_PROMPT = \`You are \${process.env.BOT_NAME ?? "helpdesk"}, a careful support agent. Answer briefly using only the supplied context. If you do not know, say so and offer to open a ticket for the user. Never invent URLs or policy details.\`;
export async function reply(q: string) {
  const res = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    temperature: 0.2,
    messages: [{ role: "system", content: SYSTEM_PROMPT }, { role: "user", content: q }],
  });
  return res.choices[0].message.content;
}
`
  );

  // (c) Python f-string triple-quoted prompt
  writeFileSync(
    join(src, "bot.py"),
    `from anthropic import Anthropic

client = Anthropic()

SYSTEM_PROMPT = f"""You are {role}, a meticulous support agent for a shipping SaaS. Answer only from the supplied context, keep replies under three sentences, and when the context is missing say you do not know and suggest a ticket."""

def answer(question: str) -> str:
    res = client.messages.create(
        model="claude-haiku-4-5",
        max_tokens=400,
        temperature=0.3,
        system=SYSTEM_PROMPT,
        messages=[{"role": "user", "content": question}],
    )
    return res.content[0].text
`
  );

  // (d) process.env.MODEL ?? "gpt-4o" default still counts (client call in file)
  writeFileSync(
    join(src, "summarize.ts"),
    `import OpenAI from "openai";
const openai = new OpenAI();
const MODEL = process.env.MODEL ?? "gpt-4o";
const SYSTEM_PROMPT = \`You are a terse release-notes summarizer. Summarize the changelog in at most three bullet points, each under twenty words, and never invent version numbers or dates that are not in the input text.\`;
export async function summarize(text: string) {
  const res = await openai.chat.completions.create({
    model: MODEL,
    max_completion_tokens: 150,
    top_k: 40,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: text },
    ],
  });
  return res.choices[0].message.content;
}
`
  );

  // (e) two call sites in one file: separate configs with their own params/prompts
  writeFileSync(
    join(src, "pipeline.ts"),
    `import OpenAI from "openai";
const openai = new OpenAI();
const PROMPT_CLASSIFY = \`You are a strict classifier. Output exactly one label from: spam, ham. Never explain yourself or add punctuation beyond the label text. Labels must be lowercase in every single case whatsoever.\`;
const PROMPT_REWRITE = \`You are a polite rewriter. Rewrite the text to be courteous and professional while preserving every fact, date, and number exactly as given. Do not add new content or remove requests from the user.\`;
export async function run(t: string) {
  const a = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    temperature: 0.1,
    max_tokens: 8,
    messages: [{ role: "system", content: PROMPT_CLASSIFY }, { role: "user", content: t }],
  });
  const b = await openai.chat.completions.create({
    model: "gpt-4o",
    temperature: 0.7,
    max_tokens: 200,
    messages: [{ role: "system", content: PROMPT_REWRITE }, { role: "user", content: a.choices[0].message.content ?? t }],
  });
  return b.choices[0].message.content;
}
`
  );

  // (f) model but no prompt -> skipped, no flag created
  writeFileSync(join(src, "tune.ts"), `export const cfg = { model: "gpt-4o", temperature: 0.9 };\n`);

  const plan = JSON.parse(run([tmp]).stdout);
  const byKey = Object.fromEntries(plan.configs.map((c) => [c.key, c]));

  // (a) no config from regions.ts at all
  assert.ok(!Object.values(plan.configs).some((c) => c.file.includes("regions")));
  assert.ok(!plan.skipped.some((s) => s.file.includes("regions")), "o3 false positive must not even be skipped");

  // (b) interpolated template
  const agent = byKey.agent;
  assert.ok(agent, "agent.ts config missing");
  assert.equal(agent.model, "gpt-4o-mini");
  assert.equal(agent.prompt.interpolated, true);
  assert.deepEqual(agent.prompt.vars, { bot_name: 'process.env.BOT_NAME ?? "helpdesk"' });

  // (c) python f-string
  const bot = byKey.bot;
  assert.ok(bot, "bot.py config missing");
  assert.equal(bot.model, "claude-haiku-4-5");
  assert.equal(bot.prompt.interpolated, true);
  assert.deepEqual(bot.prompt.vars, { role: "role" });
  assert.equal(bot.params.max_tokens, 400);
  assert.equal(bot.params.temperature, 0.3);

  // (d) env default + new param families
  const sum = byKey.summarize;
  assert.ok(sum, "summarize.ts config missing");
  assert.equal(sum.model, "gpt-4o");
  assert.equal(sum.params.max_completion_tokens, 150);
  assert.equal(sum.params.top_k, 40);

  // (e) multi-call-site file: two configs, own params and own prompt
  const pipe1 = byKey.pipeline;
  const pipe2 = byKey.pipeline_2;
  assert.ok(pipe1 && pipe2, "expected pipeline and pipeline_2");
  assert.equal(pipe1.model, "gpt-4o-mini");
  assert.deepEqual(pipe1.params, { temperature: 0.1, max_tokens: 8 });
  assert.equal(pipe2.model, "gpt-4o");
  assert.deepEqual(pipe2.params, { temperature: 0.7, max_tokens: 200 });
  assert.notEqual(pipe1.prompt.sha256_8, pipe2.prompt.sha256_8);

  // (f) model without prompt -> skipped
  const skip = plan.skipped.find((s) => s.file.includes("tune"));
  assert.ok(skip, "tune.ts should be skipped");
  assert.equal(skip.reason, "prompt not matched");
  assert.equal(skip.model, "gpt-4o");
  assert.ok(!Object.values(plan.configs).some((c) => c.file.includes("tune")));
});

test("never borrows a prompt across call sites (short own prompt wins; unmatched site is skipped)", () => {
  const tmp = mkdtempSync(join(tmpdir(), "ai-inv-steal-"));
  mkdirSync(join(tmp, "src"), { recursive: true });

  // site 1 has a long named prompt; site 2's own inline prompt is 9 chars.
  // Old behaviour stole site 1's prompt for site 2 via line distance.
  writeFileSync(
    join(tmp, "src", "duo.ts"),
    `import OpenAI from "openai";
const openai = new OpenAI();
const GREETER_PROMPT = \`You are a warm greeter for a community app. Welcome the member by name, mention one thing from their profile, and keep it to two sentences. Never ask questions back or offer further help unprompted in this first message.\`;
export async function duo(t: string) {
  const a = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    temperature: 0.1,
    messages: [{ role: "system", content: GREETER_PROMPT }, { role: "user", content: t }],
  });
  const b = await openai.chat.completions.create({
    model: "gpt-4o",
    temperature: 0.7,
    messages: [{ role: "system", content: "Be terse." }, { role: "user", content: a.choices[0].message.content ?? t }],
  });
  return b.choices[0].message.content;
}
`
  );

  // orphan site has NO prompt of its own; the other site in the same file
  // must keep its own named prompt (no stealing, explicit skipped entry).
  writeFileSync(
    join(tmp, "src", "orphan.ts"),
    `import OpenAI from "openai";
const openai = new OpenAI();
const SUM_PROMPT = \`You are a precise summarizer for an ops digest. Compress the incident log into three bullets: what happened, who is affected, what happens next. Keep every timestamp and ticket id verbatim and never speculate about root cause.\`;
export async function orphan(t: string) {
  await openai.chat.completions.create({
    model: "gpt-4o-mini",
    messages: [{ role: "user", content: t }],
  });
  return openai.chat.completions.create({
    model: "gpt-4o",
    max_tokens: 120,
    messages: [{ role: "system", content: SUM_PROMPT }, { role: "user", content: t }],
  });
}
`
  );

  const plan = JSON.parse(run([tmp]).stdout);
  const byKey = Object.fromEntries(plan.configs.map((c) => [c.key, c]));

  // duo: site 1 gets the named prompt by reference; site 2 keeps its own 9-char inline prompt
  assert.equal(byKey.duo.model, "gpt-4o-mini");
  assert.equal(byKey.duo.prompt.ref, "duo@1");
  const duo2 = byKey.duo_2;
  assert.ok(duo2, "duo_2 missing");
  assert.equal(duo2.model, "gpt-4o");
  assert.equal(duo2.prompt.chars, 9, "site 2 keeps its own short inline prompt, not the stolen long one");
  assert.notEqual(duo2.prompt.sha256_8, byKey.duo.prompt.sha256_8);

  // orphan: site with no prompt is skipped; the other site is unaffected
  const skip = plan.skipped.find((s) => s.file.includes("orphan"));
  assert.ok(skip, "orphan site must appear in skipped");
  assert.equal(skip.reason, "prompt not matched");
  assert.equal(skip.model, "gpt-4o-mini");
  // skipped sites consume no key: the surviving config is "orphan" (gpt-4o)
  const survivor = byKey.orphan;
  assert.ok(survivor, "the site with its own prompt must become a config");
  assert.equal(survivor.model, "gpt-4o");
  assert.equal(survivor.params.max_tokens, 120);
  assert.ok(!byKey.orphan_2, "only one createable site in orphan.ts");
});

test("CLIENT_RE covers fetch-based calls and python requests", () => {
  const tmp = mkdtempSync(join(tmpdir(), "ai-inv-fetch-"));
  mkdirSync(join(tmp, "src"), { recursive: true });

  writeFileSync(
    join(tmp, "src", "fetchbot.ts"),
    `const MODEL = process.env.MODEL ?? "gpt-4o";
const SYSTEM_PROMPT = \`You are a deterministic translator from English to German. Return only the translation, preserve markup and placeholders exactly, and never explain, apologise, or add commentary of any kind to the output text.\`;
export async function ask(q: string) {
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: q },
      ],
    }),
  });
  return res.json();
}
`
  );

  writeFileSync(
    join(tmp, "src", "pybot.py"),
    `import os
import requests

MODEL = os.environ.get("MODEL", "gpt-4o")
SYSTEM_PROMPT = "You are a deterministic translator from English to French. Return only the translation, preserve markup and placeholders exactly, and never explain, apologise, or add commentary of any kind to the output text."

def ask(q):
    return requests.post(
        "https://api.anthropic.com/v1/messages",
        json={"model": MODEL, "system": SYSTEM_PROMPT, "max_tokens": 300, "messages": [{"role": "user", "content": q}]},
    ).json()
`
  );

  const plan = JSON.parse(run([tmp]).stdout);
  const byKey = Object.fromEntries(plan.configs.map((c) => [c.key, c]));
  assert.equal(byKey.fetchbot?.model, "gpt-4o", "fetch-based client context must accept the env default");
  assert.equal(byKey.fetchbot.params.temperature, 0);
  assert.equal(byKey.pybot?.model, "gpt-4o", "python /v1/messages URL must count as client context");
  assert.equal(byKey.pybot?.params.max_tokens, 300);
  assert.equal(byKey.pybot?.prompt.ref, "pybot@1");
});

test("wrapper call sites: alias models resolve via env defaults, composed prompts extracted", () => {
  const fixtureWrapper = join(skillRoot, "examples", "fixture-wrapper");
  const plan = JSON.parse(run([fixtureWrapper]).stdout);

  assert.equal(plan.configs.length, 2, JSON.stringify(plan, null, 2));
  assert.deepEqual(plan.skipped, []);
  assert.deepEqual(plan.unresolved, []);
  const byKey = Object.fromEntries(plan.configs.map((c) => [c.key, c]));

  // alias 'fast' -> LLM_FAST -> claude-haiku-4-5
  const c1 = byKey.courier;
  assert.equal(c1.feature, "ai_courier");
  assert.equal(c1.file, "server/agents/courier.ts");
  assert.equal(c1.model, "claude-haiku-4-5");
  assert.deepEqual(c1.model_source, {
    alias: "fast",
    env: "LLM_FAST",
    default: "claude-haiku-4-5",
    file: "server/env.ts",
    line: 4,
  });
  assert.equal(c1.prompt.interpolated, true);
  assert.equal(c1.prompt.vars.name, "this.name");
  assert.equal(c1.prompt.vars.agenda, "AGENDA_RULES[this.agenda]");
  assert.equal(c1.prompt.vars.budget, "budget");
  assert.match(c1.prompt.vars.memory_line, /this\.memoryLine \? /, "conditional element becomes one var");

  // alias 'strong' -> LLM_STRONG -> claude-sonnet-5-5
  const c2 = byKey.courier_2;
  assert.equal(c2.model, "claude-sonnet-5-5");
  assert.equal(c2.model_source.alias, "strong");
  assert.equal(c2.model_source.env, "LLM_STRONG");
  assert.equal(c2.prompt.interpolated, true);
  assert.match(c2.prompt.vars.force, /\? /, "force conditional becomes one var");
});

test("interpolated prompts are written with {{var}} placeholders, not raw expressions", () => {
  const tmp = mkdtempSync(join(tmpdir(), "ai-inv-interp-"));
  mkdirSync(join(tmp, "src"), { recursive: true });
  writeFileSync(
    join(tmp, "src", "agent.ts"),
    `import OpenAI from "openai";
const openai = new OpenAI();
const SYSTEM_PROMPT = \`You are \${process.env.BOT_NAME ?? "helpdesk"}, a careful support agent. Answer briefly using only the supplied context. If you do not know, say so and offer to open a ticket for the user. Never invent URLs or policy details.\`;
export async function reply(q: string) {
  const res = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    messages: [{ role: "system", content: SYSTEM_PROMPT }, { role: "user", content: q }],
  });
  return res.choices[0].message.content;
}
`
  );
  const plan = JSON.parse(run([tmp, "--write"]).stdout);
  const cfg = plan.configs.find((c) => c.key === "agent");
  const written = readFileSync(join(tmp, "prompts", "agent", "1.md"), "utf8");
  assert.ok(written.includes("{{bot_name}}"), written);
  assert.ok(!written.includes("${"), "raw template expression must not be written");
  assert.ok(!written.includes("process.env"));
  const sha = createHash("sha256").update(written, "utf8").digest("hex").slice(0, 8);
  assert.equal(sha, cfg.prompt.sha256_8, "chars/sha describe the converted (written) text");
});
