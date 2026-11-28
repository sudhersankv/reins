// llm-wrappers.mjs — generic detection of LLM wrapper functions and their call
// sites. Zero deps, Node 18+.
//
// A *wrapper* is a function whose body calls a recognised LLM client/endpoint
// (CLIENT_RE). A *wrapper call site* is a call to that function (or to another
// wrapper — one level of nesting is resolved). For each call site we resolve:
//
//   - model: a literal model id, or a short alias (`model: 'fast'`) resolved
//     through the wrapper's alias map (`model === 'fast' ? ENV.llmFast : ...`
//     or a `{ fast: ENV.llmFast }` record) to an env-default assignment
//     (`llmFast: process.env.LLM_FAST || 'claude-haiku-4-5'`) found anywhere in
//     the repo. Recorded as modelSource so the rewrite keeps env overrides.
//   - prompt: the argument at the wrapper's system/prompt-named parameter
//     position. Identifiers are resolved to composed prompts built as
//     `[...].join('\n')` or string concatenation; `${expr}`, conditional
//     elements (`cond ? 'text' : ''`) and non-literal elements become
//     interpolation markers the caller turns into {{var}} placeholders.
//
// Anything that cannot be resolved mechanically is reported in `unresolved`
// for the agent to fill by hand (SKILL.md step 2).

const MODEL_ID =
  /^(?:[\w.-]+\/)?(gpt-\d[\w.-]*|o[134](?:-[\w.]+)*|claude-[\w.-]+|gemini-[\w.-]+|llama-?[\w.-]*\d[\w.-]*|mistral-[\w.-]+|mixtral-[\w.-]+|qwen-?[\w.-]*\d[\w.-]*|deepseek-[\w.-]+|kimi-[\w.-]+|glm-?[\d][\w.-]*)$/i;

const CLIENT_RE =
  /(chat\.completions\.create|responses\.create\(|messages\.create|client\.chat\(|generateContent|generateText|streamText|\/v1\/chat\/completions|\/v1\/messages|\/chat\/completions|fetch\(|ChatOpenAI|ChatAnthropic|ChatGoogleGenerativeAI|ChatMistralAI|AzureOpenAI|GoogleGenerativeAI|BedrockRuntime|OpenAI\(|Anthropic\(|MistralClient|litellm|ollama|groq)/i;

// Wrapper detection must be stricter than file-level model-id context: a bare
// fetch( or the word groq marks any HTTP helper as an "LLM wrapper" (false
// positives in real codebases). Require an LLM-endpoint/client pattern.
const WRAPPER_BODY_RE =
  /(chat\.completions\.create|responses\.create\(|messages\.create|client\.chat\(|generateContent|generateText|streamText|\/v1\/chat\/completions|\/v1\/messages|\/chat\/completions|ChatOpenAI|ChatAnthropic|ChatGoogleGenerativeAI|ChatMistralAI|AzureOpenAI|GoogleGenerativeAI|BedrockRuntime|OpenAI\(|Anthropic\(|MistralClient|litellm|ollama)/i;

const PROMPT_PARAM_RE = /system|prompt|instruction/i;
const ENV_DEFAULT_RE =
  /(\w+)\s*[:=]\s*process\.env\.([A-Z0-9_]+)\s*(?:\|\||\?\?)\s*(['"`])((?:\\[\s\S]|(?!\3)[\s\S])*)\3/g;
const ALIAS_TERNARY_RE =
  /model\s*===?\s*['"]([\w-]+)['"]\s*\?\s*(?:this\.)?ENV\.(\w+)\s*:\s*(?:this\.)?ENV\.(\w+)/g;
const ALIAS_RECORD_RE = /['"]([\w-]+)['"]\s*:\s*(?:this\.)?ENV\.(\w+)/g;
const UNION_RE = /model\??:\s*((?:['"][\w-]+['"]\s*\|?\s*){1,4})/g;

function lineOf(src, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (src.charCodeAt(i) === 10) line++;
  return line;
}

/**
 * Derive a {{var}} name from an expression: last identifier, camelCase ->
 * snake_case. `taken` is a Set of names already used; _2, _3, ... disambiguate.
 */
export function deriveVarName(expr, taken) {
  const noStrings = expr.replace(/(["'`])(?:\\[\s\S]|(?!\1)[\s\S])*\1/g, "");
  const ids = noStrings.match(/[A-Za-z_][\w]*/g);
  const rawName = ids ? ids[ids.length - 1] : "var";
  const base =
    rawName
      .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || "var";
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base}_${n}`;
  return name;
}

/** Balanced scan: index of the closing bracket matching the opener at start. */
export function matchBracket(src, start, open, close) {
  let depth = 0;
  let quote = null;
  let esc = false;
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === open) depth++;
    else if (c === close && --depth === 0) return i;
  }
  return -1;
}

/** Split a comma-separated region at top level (strings/brackets aware). */
export function splitTopLevel(src) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let esc = false;
  let cur = "";
  for (const c of src) {
    if (quote) {
      cur += c;
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "(" || c === "{" || c === "[") depth++;
    else if (c === ")" || c === "}" || c === "]") depth--;
    if (c === "," && depth === 0) {
      parts.push(cur);
      cur = "";
    } else cur += c;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}

/** Unquote a string/template literal source segment, or null if it isn't one. */
function unquote(segment) {
  const t = segment.trim();
  if (t.length < 2) return null;
  const q = t[0];
  if ((q !== '"' && q !== "'" && q !== "`") || t[t.length - 1] !== q) return null;
  return t.slice(1, -1);
}

/**
 * Find function definitions whose bodies call an LLM client (wrappers).
 * Returns [{name, file, body, promptIdx, aliasMap, fallbackField}].
 */
export function findWrappers(fileTextPairs) {
  const wrappers = [];
  const DEF_RE =
    /(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\(([^()]*)\)|(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:<[^>]*>)?\s*\(([^()]*)\)\s*(?::[^=]*)?=>/g;
  for (const [file, src] of fileTextPairs) {
    DEF_RE.lastIndex = 0;
    let m;
    while ((m = DEF_RE.exec(src)) !== null) {
      const name = m[1] ?? m[3];
      const paramsRaw = m[2] ?? m[4] ?? "";
      const brace = src.indexOf("{", m.index + m[0].length);
      if (brace === -1 || brace > m.index + m[0].length + 200) continue;
      const end = matchBracket(src, brace, "{", "}");
      if (end === -1) continue;
      const body = src.slice(brace, end + 1);
      if (!WRAPPER_BODY_RE.test(body)) continue;
      const params = splitTopLevel(paramsRaw).map((p) =>
        p.trim().replace(/[:=].*$/, "").trim().replace(/[?]/g, "")
      );
      const promptIdx = params.findIndex((p) => PROMPT_PARAM_RE.test(p));
      // alias map: ternary chains, records, and a union-typed fallback
      const aliasMap = {};
      let fallbackField = null;
      ALIAS_TERNARY_RE.lastIndex = 0;
      let t;
      while ((t = ALIAS_TERNARY_RE.exec(body)) !== null) {
        aliasMap[t[1]] = t[2];
        fallbackField = t[3];
      }
      ALIAS_RECORD_RE.lastIndex = 0;
      while ((t = ALIAS_RECORD_RE.exec(body)) !== null) aliasMap[t[1]] = t[2];
      if (fallbackField) {
        UNION_RE.lastIndex = 0;
        while ((t = UNION_RE.exec(src)) !== null) {
          for (const u of t[1].match(/['"]([\w-]+)['"]/g) ?? []) {
            const a = u.slice(1, -1);
            if (!(a in aliasMap)) aliasMap[a] = fallbackField;
          }
        }
      }
      wrappers.push({ name, file, body, params, promptIdx, aliasMap, fallbackField });
    }
  }
  return wrappers;
}

/** Repo-wide env defaults: fieldName -> {env, default, file, line}. */
function findEnvDefaults(fileTextPairs) {
  const table = {};
  for (const [file, src] of fileTextPairs) {
    ENV_DEFAULT_RE.lastIndex = 0;
    let m;
    while ((m = ENV_DEFAULT_RE.exec(src)) !== null) {
      const def = m[4];
      if (MODEL_ID.test(def.trim())) {
        table[m[1]] = { env: m[2], default: def.trim(), file, line: lineOf(src, m.index) };
      }
    }
  }
  return table;
}

/**
 * Resolve a prompt argument to a synthetic raw text (with ${...} markers for
 * every dynamic part) or null. Handles literals, identifiers bound to
 * `[...].join(sep)` or string concatenation, and `<id> + <literal>` suffixes.
 */
function resolvePromptArg(arg, src, callIndex) {
  const t = arg.trim();
  const literal = unquote(t);
  if (literal !== null) return { raw: literal, composed: false };

  const elements = [];
  let sep = "\n";

  // inline array literal passed directly: [ ... ].join('\n')
  if (t.startsWith("[")) {
    const close = matchBracket(t, 0, "[", "]");
    if (close === -1) return null;
    const joinM = /\.join\(\s*(['"`])([\s\S]*?)\1\s*\)/.exec(t.slice(close, close + 80));
    if (joinM) sep = joinM[2].replace(/\\n/g, "\n").replace(/\\t/g, "\t");
    for (const el of splitTopLevel(t.slice(1, close))) elements.push(el.trim());
    return finishElements(elements, sep);
  }

  const idMatch = /^([A-Za-z_$][\w$]*)\s*((?:\+\s*[\s\S]*)?)$/.exec(t);
  if (!idMatch) return null;
  const [, id, suffix] = idMatch;

  // identifier bound to an array join: [ ... ].filter(...).join('\n')
  const arrRe = new RegExp(`(?:const|let)\\s+${id}\\s*=\\s*\\[`, "g");
  arrRe.lastIndex = 0;
  let am = null;
  let lastArr = null;
  while ((am = arrRe.exec(src)) !== null) {
    if (am.index < callIndex) lastArr = am; // nearest declaration before the call
  }
  if (lastArr) {
    const open = lastArr.index + lastArr[0].length - 1;
    const close = matchBracket(src, open, "[", "]");
    if (close !== -1) {
      const joinM = /\.join\(\s*(['"`])([\s\S]*?)\1\s*\)/.exec(src.slice(close, close + 80));
      if (joinM) sep = joinM[2].replace(/\\n/g, "\n").replace(/\\t/g, "\t");
      for (const el of splitTopLevel(src.slice(open + 1, close))) {
        elements.push(el.trim());
      }
    }
  } else {
    // identifier bound to string concatenation: `...` + 'x' + "..."
    const strRe = new RegExp(`(?:const|let)\\s+${id}\\s*=\\s*([^\n]+)$`, "m");
    const sm = strRe.exec(src);
    if (!sm || sm.index >= callIndex) return null;
    for (const part of splitConcat(sm[1])) elements.push(part.trim());
  }
  // call-site suffix: sys + `\nExtra rules`
  if (suffix) {
    for (const part of splitConcat(suffix.replace(/^\s*\+\s*/, ""))) {
      elements.push(part.trim());
    }
  }
  return finishElements(elements, sep);
}

/** Elements -> synthetic raw text; non-literal elements become {{var}} + preVars. */
function finishElements(elements, sep) {
  const raws = [];
  const preVars = {};
  const taken = new Set();
  for (const el of elements) {
    if (!el || el === "''" || el === '""' || el === "``") continue;
    const lit = unquote(el);
    if (lit !== null) {
      raws.push(lit);
      continue;
    }
    // conditional or any other non-literal element -> one {{var}} placeholder
    const name = deriveVarName(el, taken);
    taken.add(name);
    preVars[name] = el.replace(/\s+/g, " ").trim();
    raws.push(`{{${name}}}`);
  }
  if (raws.length === 0) return null;
  return { raw: raws.join(sep), composed: true, preVars };
}

/** Split a `a + b + c` concatenation at top level. */
function splitConcat(src) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let esc = false;
  let cur = "";
  for (const c of src) {
    if (quote) {
      cur += c;
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "(" || c === "{" || c === "[") depth++;
    else if (c === ")" || c === "}" || c === "]") depth--;
    if (c === "+" && depth === 0) {
      parts.push(cur);
      cur = "";
    } else cur += c;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}

/**
 * Scan for wrapper call sites. Returns { sites, unresolved } where sites look
 * like scanFile sites ({model, modelSource?, line, prompt, params}).
 */
export function findWrapperSites(fileTextPairs, relOf) {
  const wrappers = findWrappers(fileTextPairs);
  const envDefaults = findEnvDefaults(fileTextPairs);
  for (const d of Object.values(envDefaults)) d.file = relOf(d.file);
  const sites = [];
  const unresolved = [];
  const wrapperFiles = new Set(wrappers.map((w) => relOf(w.file)));
  if (wrappers.length === 0) return { sites, unresolved, wrapperFiles };

  const byName = new Map(wrappers.map((w) => [w.name, w]));
  const callRe = new RegExp(
    `\\b(${wrappers.map((w) => w.name).join("|")})\\s*(?:<[^>\n]*>)?\\s*\\(`,
    "g"
  );

  for (const [file, src] of fileTextPairs) {
    callRe.lastIndex = 0;
    let m;
    while ((m = callRe.exec(src)) !== null) {
      const w = byName.get(m[1]);
      // skip the wrapper's own definition
      const before = src.slice(Math.max(0, m.index - 12), m.index);
      if (/function\s+$|=\s*(?:async\s*)?$/.test(before)) continue;
      const openParen = m.index + m[0].length - 1;
      const closeParen = matchBracket(src, openParen, "(", ")");
      if (closeParen === -1) continue;
      const argsText = src.slice(openParen + 1, closeParen);
      const args = splitTopLevel(argsText);
      const line = lineOf(src, m.index);
      const rel = relOf(file);

      // model: literal id or alias through the wrapper's map
      let model = null;
      let modelSource = null;
      const litM = /model\s*:\s*(['"`])([\w./-]+)\1/.exec(argsText);
      if (litM && MODEL_ID.test(litM[2])) {
        model = litM[2];
      } else {
        const aliasM = /model\s*:\s*['"]([\w-]+)['"]/.exec(argsText);
        const alias = aliasM?.[1];
        const field = (alias && w.aliasMap[alias]) ?? w.fallbackField;
        if (field && envDefaults[field]) {
          const d = envDefaults[field];
          model = d.default;
          modelSource = {
            alias: alias ?? field,
            env: d.env,
            default: d.default,
            file: d.file,
            line: d.line,
          };
        }
      }

      // prompt at the wrapper's prompt-param position
      let prompt = null;
      let promptReason = null;
      if (w.promptIdx === -1) {
        promptReason = `wrapper ${w.name} has no system/prompt-named parameter`;
      } else if (args.length <= w.promptIdx) {
        promptReason = `call passes ${args.length} args, prompt is arg ${w.promptIdx + 1}`;
      } else {
        const resolved = resolvePromptArg(args[w.promptIdx], src, m.index);
        if (resolved) {
          prompt = {
            raw: resolved.raw,
            line,
            index: m.index,
            fString: false,
            formatAfter: false,
            refName: null,
            inline: false,
            preVars: resolved.preVars ?? {},
          };
        } else {
          promptReason = `prompt arg is not a literal or resolvable array/concat (${args[w.promptIdx].trim().slice(0, 60)})`;
        }
      }

      if (!model) {
        unresolved.push({ file: rel, line, reason: "model not resolved (no literal id or known alias)" });
        continue;
      }
      if (!prompt) {
        unresolved.push({ file: rel, line, reason: promptReason ?? "prompt not matched", model });
        continue;
      }
      const site = { model, line, prompt, params: {} };
      if (modelSource) site.modelSource = modelSource;
      sites.push({ rel, site });
    }
  }
  return { sites, unresolved, wrapperFiles };
}
