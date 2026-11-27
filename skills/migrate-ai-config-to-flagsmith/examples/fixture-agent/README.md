# fixture-agent

A tiny TypeScript "support bot" with two hard-coded AI call sites, used by the
skill's tests and as the demo target:

- `src/triage.ts` — OpenAI-style call: `gpt-4o-mini`, `temperature`, `max_tokens`,
  system prompt in a `const ... PROMPT` template literal.
- `src/answer.ts` — Anthropic-style call: `claude-haiku-4-5`, `max_tokens`,
  `temperature`, system prompt inline in the `system:` field.

It is intentionally not wired to run (no dependencies installed); it exists as
scan input for `scripts/inventory.mjs`.
