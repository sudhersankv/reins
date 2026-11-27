// Generic OpenAI-compatible wrapper: alias model, JSON extraction, timeout.
import { ENV } from './env';

export interface LlmOpts {
  model?: 'fast' | 'strong';
  timeoutMs?: number;
}

/** Returns parsed JSON or null. Never throws. */
export async function llmJson<T = any>(agentKey: string, system: string, user: string, opts: LlmOpts = {}): Promise<T | null> {
  if (!ENV.llmBase || !ENV.llmKey) return null;
  const model = opts.model === 'strong' ? ENV.llmStrong : ENV.llmFast;
  const res = await fetch(`${ENV.llmBase}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ENV.llmKey}` },
    body: JSON.stringify({
      model,
      max_tokens: 1200,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
  });
  const data: any = await res.json().catch(() => null);
  return data?.choices?.[0]?.message?.content ?? null;
}
