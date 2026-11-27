export const ENV = {
  llmBase: (process.env.LLM_BASE_URL ?? '').replace(/\/+$/, ''),
  llmKey: process.env.LLM_API_KEY ?? '',
  llmFast: process.env.LLM_FAST || 'claude-haiku-4-5',
  llmStrong: process.env.LLM_STRONG || 'claude-sonnet-5-5',
};
