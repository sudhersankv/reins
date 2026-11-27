# Rewriting the code (step 4)

Replace each hard-coded constant with a read of the `ai_<key>` flag. Three
rules, always:

1. **The old values stay in code as defaults.** If the flag is disabled,
   missing, or its value fails to parse/validate, use the defaults. Never throw.
2. **Prompt text is not in the flag.** Load `prompts/<key>/<version>.md` where
   `<version>` comes from the value's `prompt` field (`<key>@<version>`).
3. **Validate before use:** object with `reins === 1`, string `model`,
   optional string `prompt`, optional object `params`. Anything else → defaults.

## TypeScript (official Flagsmith Node SDK)

```ts
import Flagsmith from "flagsmith-nodejs";
import { readFile } from "node:fs/promises";

const flagsmith = new Flagsmith({
  environmentKey: process.env.FLAGSMITH_SERVER_KEY!,
  apiUrl: process.env.FLAGSMITH_API_URL, // self-hosted only
});

// OLD (kept as defaults):
const DEFAULT_MODEL = "gpt-4o-mini";
const DEFAULT_PARAMS = { temperature: 0.2, max_tokens: 64 };

type AIConfigValue = {
  reins: number;
  variant: string;
  model: string;
  prompt?: string;
  params?: Record<string, unknown>;
};

async function getAiConfig(key: string, identity?: string) {
  const fallback = { model: DEFAULT_MODEL, params: DEFAULT_PARAMS, promptText: DEFAULT_PROMPT };
  try {
    const flags = identity
      ? await flagsmith.getIdentityFlags(identity)
      : await flagsmith.getEnvironmentFlags();
    if (!flags.isFeatureEnabled(`ai_${key}`)) return fallback;      // kill switch
    const raw = flags.getFeatureValue(`ai_${key}`);
    const v = (typeof raw === "string" ? JSON.parse(raw) : raw) as AIConfigValue;
    if (v?.reins !== 1 || typeof v.model !== "string") return fallback;
    const promptText = v.prompt
      ? await readFile(`prompts/${key}/${v.prompt.split("@")[1]}.md`, "utf8")
      : DEFAULT_PROMPT;
    return {
      model: v.model,
      params: { ...DEFAULT_PARAMS, ...(v.params ?? {}) },
      promptText,
    };
  } catch {
    return fallback;                                                 // never throw
  }
}
```

## Python (official flagsmith package)

```python
from flagsmith import Flagsmith
import json, pathlib

flagsmith = Flagsmith(environment_key=os.environ["FLAGSMITH_SERVER_KEY"],
                      api_url=os.environ.get("FLAGSMITH_API_URL"))  # self-hosted

DEFAULT_MODEL = "claude-haiku-4-5"
DEFAULT_PARAMS = {"max_tokens": 400, "temperature": 0.3}

def get_ai_config(key: str) -> dict:
    fallback = {"model": DEFAULT_MODEL, "params": DEFAULT_PARAMS, "prompt_text": DEFAULT_PROMPT}
    try:
        flags = flagsmith.get_environment_flags()
        if not flags.is_feature_enabled(f"ai_{key}"):
            return fallback                                          # kill switch
        raw = flags.get_feature_value(f"ai_{key}")
        v = json.loads(raw) if isinstance(raw, str) else raw
        if not isinstance(v, dict) or v.get("reins") != 1 or not isinstance(v.get("model"), str):
            return fallback
        prompt_text = DEFAULT_PROMPT
        if isinstance(v.get("prompt"), str):
            version = v["prompt"].split("@", 1)[1]
            prompt_text = pathlib.Path(f"prompts/{key}/{version}.md").read_text()
        return {"model": v["model"], "params": {**DEFAULT_PARAMS, **v.get("params", {})},
                "prompt_text": prompt_text}
    except Exception:
        return fallback                                              # never throw
```

## If the repo uses the Reins SDK

Skip the above — `reins.get()` already implements this convention (flag read,
validation, prompt store, defaults, never throws):

```ts
const cfg = await reins.get(key, { identity, sessionId });
// cfg.model, cfg.params, cfg.prompt.text — with code defaults as fallback
```

## Aliased models (`model_source` in the plan)

When the plan records `model_source: {alias, env, default, ...}`, the old code
selected the model through an env var. Keep that override working — flag wins
when enabled, env var remains the override, old default last:

```ts
const cfg = await getAiConfig("courier", {
  model: process.env.LLM_FAST || "claude-haiku-4-5", // was: ENV.llmFast default
  params: DEFAULT_PARAMS,
  promptText: DEFAULT_PROMPT,
});
```

## Tidy-up checklist

- Delete the old constants only after the PR is merged and prod parity passes;
  until then they ARE the defaults.
- Prompts marked `interpolated` in the plan contain `{{var}}` placeholders.
  Render them with the mapping the human confirmed at the plan gate
  (e.g. `promptText.replaceAll("{{bot_name}}", process.env.BOT_NAME ?? "helpdesk")`)
  — the original expression is the source of truth for each variable's value.
- Do not log the flag value or prompt text — log `model`, `prompt` ref and
  `params` keys only.
- `.env`/secrets stay put; this migration moves prompts/models/params only.
