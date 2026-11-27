# fixture-wrapper

Mirrors a real-world LLM setup the inventory must handle generically:

- `server/llm.ts` — an LLM **wrapper** (`llmJson`) around `fetch('/chat/completions')`
  with a model **alias** (`'fast' | 'strong'`) mapped to `ENV.llmFast/llmStrong`.
- `server/env.ts` — env-default model ids (`process.env.LLM_FAST || 'claude-haiku-4-5'`).
- `server/agents/courier.ts` — two call sites with **composed prompts**
  (array of literals + conditional element, `.filter(Boolean).join('\n')` and
  plain `.join('\n')`), one per alias.

Expected plan: two configs — `courier` (model `claude-haiku-4-5`, alias `fast`)
and `courier_2` (model `claude-sonnet-5-5`, alias `strong`) — both
`interpolated: true` with `vars`, plus a `model_source` on each. No `skipped`.
