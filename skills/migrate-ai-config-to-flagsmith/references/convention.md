# Flag convention (condensed from Reins SPEC §3)

One Flagsmith feature per AI config (one per LLM call site / agent).

- **Feature name:** `ai_<config_key>`, snake_case. Example: `ai_support_bot`.
- **Feature type:** multivariate-capable. Tag `ai-config` when tags are available.
- **Every value** (the control value and, later, each multivariate option) is a
  JSON string matching **AIConfigValue v1**:

```json
{
  "reins": 1,
  "variant": "control",
  "model": "anthropic/claude-haiku-4-5",
  "prompt": "support_bot@1",
  "params": { "temperature": 0.3, "max_tokens": 400 }
}
```

| Field | Rule |
|---|---|
| `reins` | Schema version. Must be `1`. |
| `variant` | The **control value always uses `"control"`** — Flagsmith's reserved variant key (verified on the live instance: Experimentation attributes control traffic under key `control`, and `control` is rejected as an option key). Each multivariate option's value uses that option's `key` (e.g. `"candidate"`), because Experimentation attributes exposures by key. |
| `model` | `provider/model-id` or a bare model id. Free-form string; the app maps it to its client. |
| `prompt` | Prompt ref `name@version`. **Required.** Inline prompt text is **not** allowed in the flag. (So a call site with no detectable prompt is not migrated — it lands in the plan's `skipped` list for a human to handle.) |
| `params` | Optional object of model parameters (`temperature`, `top_p`, `top_k`, `max_tokens`, `max_output_tokens`, `max_completion_tokens`, ...). Passed through untouched. |

- **A newly migrated config has NO multivariate options** — just the control
  value. Options are added only when a candidate is introduced (their keys must
  be set via the mv-options endpoint *after* creation; keys in the create body
  are silently ignored).
- **Flag disabled → the app uses code defaults.** This is the kill switch.
- **Invalid JSON or schema → the app uses code defaults and logs a warning. Never throws.**

## Git prompt store layout

```
prompts/
  support_bot/
    1.md
    2.md
```

Prompt ref `support_bot@1` = `prompts/support_bot/1.md`. New prompt version =
new file `2.md` and a bump of the `prompt` field in the flag value — never edit
a numbered file in place. `{{variable}}` placeholders are rendered by the app.
