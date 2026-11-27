#!/usr/bin/env node
/**
 * inventory.mjs — scan a repo for hard-coded AI settings and write a compact
 * migration plan (skill step 1). Zero deps, Node 18+, cross-platform.
 *
 * Usage:
 *   node scripts/inventory.mjs [dir] [--write] [--out plan.json] [--min-prompt-chars N] [--pretty]
 *
 * Finds, in .js/.jsx/.ts/.tsx/.mjs/.cjs/.py files:
 *   - model ids (gpt-*, o1/o3/o4*, claude-*, gemini-*, llama*, mistral*,
 *     qwen*, deepseek*, kimi*, glm*), optionally provider-prefixed. To avoid
 *     false positives like `const REGION = "o3"`, a bare model string is only
 *     accepted when it is provider-prefixed (`openai/gpt-4o`), assigned to a
 *     `model:`/`model=` key, or (for non-o-series ids) the file contains a
 *     recognised LLM client call.
 *   - system prompts: long string literals assigned to names containing
 *     system/prompt/instruction, or after {"role":"system","content": ...}.
 *     Interpolated prompts (${...}, f-strings, %(...)s, .format() are flagged
 *     `"interpolated": true`; detected expressions become {{var}} placeholders
 *     with a vars mapping the human must confirm at the plan-approval gate.
 *   - model params: temperature, top_p, top_k, max_tokens, max_output_tokens,
 *     max_completion_tokens.
 *   - LLM wrappers (see llm-wrappers.mjs): functions whose bodies call a
 *     recognised LLM endpoint are wrappers; their call sites are LLM call
 *     sites. Model aliases (model: 'fast') are resolved through the wrapper's
 *     alias map to env-default model ids (recorded as model_source), and
 *     composed prompts ([...].join('\n'), concatenations, conditional
 *     elements) are templated with {{var}} placeholders. Call sites that
 *     cannot be resolved mechanically land in "unresolved" for hand-filling.
 *
 * One config per call site (a file may yield several). Sites missing a model
 * or a prompt are listed under "skipped" — SPEC requires both.
 *
 * Output: {configs:[{key,feature:"ai_<key>",file,line,model,params,
 *          prompt:{ref,chars,sha256_8,interpolated?,vars?}}], skipped:[...]}
 * Never prints prompt text (token efficiency). --write extracts prompts to
 * <dir>/prompts/<key>/<N>.md (N = next free version). --out writes the plan
 * as UTF-8 (shell `>` is UTF-16 on Windows PowerShell 5.1 and breaks JSON).
 */
import { createHash } from "node:crypto";
import {
  readdirSync,
  readFileSync,
  statSync,
  mkdirSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { join, resolve, relative, extname, basename, dirname } from "node:path";
import { findWrapperSites, deriveVarName } from "./llm-wrappers.mjs";

const EXTENSIONS = new Set([".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".py"]);
const IGNORE_DIRS = new Set([
  "node_modules", ".git", "dist", "build", "out", ".next", ".turbo",
  "coverage", "__pycache__", ".venv", "venv", "vendor", "target", ".idea",
  // agent tooling: an installed copy of this skill must not scan itself
  ".opencode", ".claude", ".codex", ".agents",
]);
const MAX_FILE_BYTES = 512 * 1024;
// How far params may drift from their model id, and how far an inline prompt
// may sit from its own call's model id (chars).
const PARAM_WINDOW_BEFORE = 2;
const PARAM_WINDOW_AFTER = 15;
const INLINE_PROMPT_WINDOW = 2500;

// Whole-string match (after trim), optional "provider/" prefix.
const MODEL_ID =
  /^(?:[\w.-]+\/)?(gpt-\d[\w.-]*|o[134](?:-[\w.]+)*|claude-[\w.-]+|gemini-[\w.-]+|llama-?[\w.-]*\d[\w.-]*|mistral-[\w.-]+|mixtral-[\w.-]+|qwen-?[\w.-]*\d[\w.-]*|deepseek-[\w.-]+|kimi-[\w.-]+|glm-?[\d][\w.-]*)$/i;
const O_SERIES = /^(?:[\w.-]+\/)?o[134](?:-[\w.]+)*$/i;
// Recognised LLM client calls/imports/URLs — file-level context for unprefixed ids.
const CLIENT_RE =
  /(chat\.completions\.create|responses\.create\(|messages\.create|client\.chat\(|generateContent|generateText|streamText|\/v1\/chat\/completions|\/v1\/messages|fetch\(|ChatOpenAI|ChatAnthropic|ChatGoogleGenerativeAI|ChatMistralAI|AzureOpenAI|GoogleGenerativeAI|BedrockRuntime|OpenAI\(|Anthropic\(|MistralClient|litellm|ollama|groq)/i;
// `model:` / `model=` (optionally quoted key) immediately before the string.
const MODEL_KEY_RE = /\bmodel[\w-]*["']?\s*[:=]\s*\(?\s*$/i;

const PARAM_RE =
  /\b(temperature|top_p|top_k|max_tokens|max_output_tokens|max_completion_tokens)["']?\s*[:=]\s*(-?\d+(?:\.\d+)?)/g;

// String literals: python triple quotes first, then '...' "..." `...`.
const STRING_RE = /("""|'''|["'`])((?:\\[\s\S]|(?!\1)[\s\S])*?)\1/g;

// Context immediately before a string literal that marks it as a system prompt
// (an optional string prefix like f/rf/fr sits between the operator and the quote).
const NAME_ASSIGN_RE = /(?:system|prompt|instruction)[\w-]*\s*[:=]\s*\(?\s*[rRbBfF]{0,2}$/i;
const ROLE_SYSTEM_RE =
  /["']?role["']?\s*:\s*["']system["']\s*,\s*["'\w-]*content["']?\s*:\s*[rRbBfF]{0,2}$/i;
// Captures the variable a prompt is assigned to, so it can be matched to the
// call site that references it. Generic keys are ignored (too common to search).
const NAME_CAPTURE_RE = /([A-Za-z_$][\w$]*)\s*[:=]\s*\(?\s*[rRbBfF]{0,2}$/;
const NAME_STOP = new Set(["system", "prompt", "instruction", "instructions", "content", "messages", "model"]);
const NAME_USAGE_WINDOW = 4000; // chars after the model id to search for the reference

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!IGNORE_DIRS.has(entry.name)) yield* walk(join(dir, entry.name));
    } else if (entry.isFile()) {
      yield join(dir, entry.name);
    }
  }
}

function lineOf(src, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (src.charCodeAt(i) === 10) line++;
  return line;
}

function slug(name) {
  let s = name
    .toLowerCase()
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!s) s = "config";
  if (/^\d/.test(s)) s = `cfg_${s}`;
  return s;
}

function nextPromptVersion(root, key) {
  const dir = join(root, "prompts", key);
  if (!existsSync(dir)) return 1;
  let max = 0;
  for (const f of readdirSync(dir)) {
    const m = /^(\d+)\.md$/.exec(f);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max + 1;
}

/**
 * Convert interpolated prompts to {{var}} placeholders. Returns the text to
 * write plus a vars mapping (var name -> original expression) the human must
 * confirm. Positional %s / .format() are flagged but not auto-converted.
 */
function processPrompt(raw, { fString, formatAfter }) {
  const vars = {};
  const taken = new Set();
  let interpolated = false;
  const varName = (expr) => {
    const name = deriveVarName(expr, taken);
    taken.add(name);
    return name;
  };
  // JS/TS template literals: ${expr} (escaped \$ is not interpolation)
  let text = raw.replace(/(^|[^\\])\$\{([^{}]*)\}/g, (m, pre, expr) => {
    interpolated = true;
    const name = varName(expr);
    vars[name] = expr.trim();
    return `${pre}{{${name}}}`;
  });
  // Python f-strings: {expr} (note: literal {{ }} is misread — confirm at gate)
  if (fString) {
    text = text.replace(/\{([^{}]+)\}/g, (m, expr) => {
      interpolated = true;
      const name = varName(expr);
      vars[name] = expr.trim();
      return `{{${name}}}`;
    });
  }
  // Python %-format with named keys: %(name)s
  text = text.replace(/%\(([\w]+)\)[#0 +.-]*\d*(?:\.\d+)?[sdfr]/g, (m, name) => {
    interpolated = true;
    const v = varName(name);
    vars[v] = `%(${name})`;
    return `{{${v}}}`;
  });
  if (!interpolated && (formatAfter || /%[sdfr]/.test(raw))) interpolated = true;
  return { text, interpolated, vars };
}

function scanFile(root, file, minPromptChars) {
  const rel = relative(root, file).split("\\").join("/");
  let src;
  try {
    if (statSync(file).size > MAX_FILE_BYTES) return null;
    src = readFileSync(file, "utf8").replace(/^\uFEFF/, ""); // strip BOM
  } catch {
    return null;
  }
  const hasClientCall = CLIENT_RE.test(src);

  const models = []; // {value, line}
  const promptCands = []; // {raw, line, fString, formatAfter}
  const params = []; // {name, value, line}

  STRING_RE.lastIndex = 0;
  let m;
  while ((m = STRING_RE.exec(src)) !== null) {
    const raw = m[2];
    const trimmed = raw.trim();
    if (MODEL_ID.test(trimmed)) {
      const before = src.slice(Math.max(0, m.index - 120), m.index);
      const accept =
        trimmed.includes("/") ||
        MODEL_KEY_RE.test(before) ||
        (!O_SERIES.test(trimmed) && hasClientCall);
      if (accept) models.push({ value: trimmed, line: lineOf(src, m.index), index: m.index });
      continue;
    }
    {
      const before = src.slice(Math.max(0, m.index - 500), m.index);
      const named = NAME_ASSIGN_RE.test(before);
      const roleInline = ROLE_SYSTEM_RE.test(before);
      if (named || roleInline) {
        const pre = src.slice(Math.max(0, m.index - 3), m.index);
        const fString = /(?:^|[^A-Za-z0-9_])[fF]$/.test(pre);
        const formatAfter = src.startsWith(".format(", m.index + m[0].length);
        let refName = null;
        if (named) {
          const cap = NAME_CAPTURE_RE.exec(before);
          if (cap && cap[1].length >= 4 && !NAME_STOP.has(cap[1].toLowerCase())) {
            refName = cap[1];
          }
        }
        // Inline = the prompt sits directly in the call (`system: "..."` or a
        // {"role":"system","content":...} entry), not behind a variable. Inline
        // prompts may be any length; named ones must clear minPromptChars.
        const inline = roleInline || (named && refName === null);
        if (raw.trim().length >= (inline ? 1 : minPromptChars)) {
          promptCands.push({ raw, line: lineOf(src, m.index), index: m.index, fString, formatAfter, refName, inline });
        }
      }
    }
  }

  PARAM_RE.lastIndex = 0;
  while ((m = PARAM_RE.exec(src)) !== null) {
    params.push({ name: m[1], value: Number(m[2]), line: lineOf(src, m.index) });
  }

  if (models.length === 0 && promptCands.length === 0 && params.length === 0) {
    return null;
  }

  // One site per call site: params near the model, nearest prompt claimed once.
  const sites = [];
  const usedPrompts = new Set();
  if (models.length === 0) {
    const all = {};
    for (const p of params) if (!(p.name in all)) all[p.name] = p.value;
    let prompt = null;
    let bestIdx = -1;
    for (let i = 0; i < promptCands.length; i++) {
      if (prompt === null || promptCands[i].raw.length > prompt.raw.length) {
        prompt = promptCands[i];
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) usedPrompts.add(bestIdx);
    sites.push({ model: null, line: (prompt ?? params[0]).line, prompt, params: all });
  } else {
    for (let j = 0; j < models.length; j++) {
      const mod = models[j];
      const nextModelIdx = j + 1 < models.length ? models[j + 1].index : Infinity;
      const siteParams = {};
      for (const p of params) {
        if (
          p.line >= mod.line - PARAM_WINDOW_BEFORE &&
          p.line <= mod.line + PARAM_WINDOW_AFTER &&
          !(p.name in siteParams)
        ) {
          siteParams[p.name] = p.value;
        }
      }
      // A prompt belongs to a site ONLY via (b) an identifier the call
      // references by name, or (a) a string directly in this call's
      // messages/system arg. Never borrow another site's prompt.
      let best = -1;
      let bestUsage = NAME_USAGE_WINDOW + 1;
      for (let i = 0; i < promptCands.length; i++) {
        if (usedPrompts.has(i) || !promptCands[i].refName) continue;
        const at = src.indexOf(promptCands[i].refName, mod.index);
        // the reference must be inside THIS call (before the next model id)
        if (at !== -1 && at < nextModelIdx && at - mod.index < bestUsage) {
          bestUsage = at - mod.index;
          best = i;
        }
      }
      if (best === -1) {
        for (let i = 0; i < promptCands.length; i++) {
          if (usedPrompts.has(i) || !promptCands[i].inline) continue;
          const pc = promptCands[i];
          if (
            pc.index > mod.index &&
            pc.index < nextModelIdx &&
            pc.index - mod.index <= INLINE_PROMPT_WINDOW &&
            (best === -1 || pc.index < promptCands[best].index)
          ) {
            best = i;
          }
        }
      }
      const prompt = best >= 0 ? promptCands[best] : null;
      if (best >= 0) usedPrompts.add(best);
      sites.push({ model: mod.value, line: mod.line, prompt, params: siteParams });
    }
  }
  // Prompts no model claimed: separate skipped sites (reason: no model).
  for (let i = 0; i < promptCands.length; i++) {
    if (!usedPrompts.has(i)) {
      sites.push({ model: null, line: promptCands[i].line, prompt: promptCands[i], params: {} });
    }
  }
  return { rel, sites };
}

function main() {
  const args = process.argv.slice(2);
  let dir = ".";
  let write = false;
  let pretty = false;
  let out = null;
  let minPromptChars = 120;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--write") write = true;
    else if (args[i] === "--pretty") pretty = true;
    else if (args[i] === "--out") out = args[++i];
    else if (args[i] === "--min-prompt-chars") minPromptChars = Number(args[++i]);
    else if (!args[i].startsWith("-")) dir = args[i];
  }
  const root = resolve(dir);

  let files = 0;
  const found = [];
  const fileTextPairs = [];
  for (const file of walk(root)) {
    if (!EXTENSIONS.has(extname(file))) continue;
    files++;
    const r = scanFile(root, file, minPromptChars);
    if (r) found.push(r);
    try {
      fileTextPairs.push([file, readFileSync(file, "utf8")]);
    } catch { /* unreadable files are skipped above too */ }
  }
  found.sort((a, b) => a.rel.localeCompare(b.rel));

  // LLM wrapper pass: resolve wrapper call sites (alias models, composed prompts)
  const relOf = (abs) => relative(root, abs).split("\\").join("/");
  const { sites: wrapperSites, unresolved, wrapperFiles } = findWrapperSites(fileTextPairs, relOf);
  for (const { rel, site } of wrapperSites) {
    let entry = found.find((f) => f.rel === rel);
    if (!entry) {
      entry = { rel, sites: [] };
      found.push(entry);
      found.sort((a, b) => a.rel.localeCompare(b.rel));
    }
    const dupe = entry.sites.some(
      (s) =>
        Math.abs(s.line - site.line) <= 1 ||
        (s.model === site.model && s.prompt && site.prompt && s.prompt.raw === site.prompt.raw)
    );
    if (!dupe) entry.sites.push(site);
  }

  const usedKeys = new Set();
  const configs = [];
  const skippedRaw = [];
  for (const r of found) {
    for (const site of r.sites) {
      if (!site.model || !site.prompt) {
        const entry = { file: r.rel, line: site.line, reason: site.model ? "prompt not matched" : "no model" };
        if (site.model) entry.model = site.model;
        skippedRaw.push(entry);
        continue;
      }
      let key = slug(basename(r.rel));
      for (let n = 2; usedKeys.has(key); n++) key = `${slug(basename(r.rel))}_${n}`;
      usedKeys.add(key);
      const processed = processPrompt(site.prompt.raw, site.prompt);
      if (site.prompt.preVars && Object.keys(site.prompt.preVars).length > 0) {
        processed.interpolated = true;
        processed.vars = { ...site.prompt.preVars, ...processed.vars };
      }
      const version = nextPromptVersion(root, key);
      if (write) {
        const dir2 = join(root, "prompts", key);
        mkdirSync(dir2, { recursive: true });
        writeFileSync(join(dir2, `${version}.md`), processed.text, "utf8");
      }
      const cfg = {
        key,
        feature: `ai_${key}`,
        file: r.rel,
        line: site.line,
        model: site.model,
        ...(site.modelSource ? { model_source: site.modelSource } : {}),
        params: site.params,
        prompt: {
          ref: `${key}@${version}`,
          chars: processed.text.length,
          sha256_8: createHash("sha256").update(processed.text, "utf8").digest("hex").slice(0, 8),
        },
      };
      if (processed.interpolated) {
        cfg.prompt.interpolated = true;
        cfg.prompt.vars = processed.vars;
      }
      configs.push(cfg);
    }
  }

  // Wrapper definition files are machinery, not call sites: drop their
  // params/prompt-only "no model" noise ("prompt not matched" stays).
  const skipped = skippedRaw.filter(
    (s) => !(s.reason === "no model" && wrapperFiles.has(s.file))
  );

  const plan = JSON.stringify({ configs, skipped, unresolved }, null, pretty ? 2 : 0) + "\n";
  console.error(
    `inventory: scanned ${files} files, found ${configs.length} config(s), ` +
      `${skipped.length} skipped, ${unresolved.length} unresolved` +
      (write ? ", prompts written" : " (dry run: pass --write to extract prompts)") +
      (out ? `, plan -> ${out}` : "")
  );
  if (out) {
    mkdirSync(dirname(resolve(out)), { recursive: true });
    writeFileSync(resolve(out), plan, "utf8");
  } else {
    process.stdout.write(plan);
  }
}

main();
