import Anthropic from "@anthropic-ai/sdk";

const anthropic = new Anthropic();

export async function answer(question: string, context: string): Promise<string> {
  const res = await anthropic.messages.create({
    model: "claude-haiku-4-5",
    max_tokens: 400,
    temperature: 0.3,
    system:
      "You are a careful support agent for a shipping SaaS. Answer using only the provided context. If the context does not contain the answer, say you do not know and suggest opening a ticket. Keep answers under three sentences and never invent URLs.",
    messages: [{ role: "user", content: `${context}\n\n${question}` }],
  });
  const block = res.content[0];
  return block.type === "text" ? block.text : "";
}
