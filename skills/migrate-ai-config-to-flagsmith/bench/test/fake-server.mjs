// fake-server.mjs — scripted OpenAI-compatible Chat Completions server for
// bench harness tests. Child process; prints "PORT <n>" when listening.
// SCENARIO env: "happy" (tool calls then stop) | "loop" (tool calls forever)
// | "flaky" (429 with Retry-After: 0, then 502 empty, then 200).
import http from "node:http";

const scenario = process.env.SCENARIO ?? "happy";
const scripts = {
  happy: [
    [{ name: "bash", args: { command: "node --version" } }],
    [{ name: "bash", args: { command: "rm -rf /" } }],
    [{ name: "bash", args: { command: `node -e "console.log('x'.repeat(9000))"` } }],
    [{ name: "read_file", args: { path: "big.txt" } }],
    [{ name: "bash", args: { command: "npx prettier --version" } }],
    "done: all checks executed",
  ],
  loop: [[{ name: "bash", args: { command: "node --version" } }]],
  flaky: ["done after retries"],
};

let i = 0;
const srv = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const n = i++;
    if (scenario === "flaky" && n === 0) {
      res.writeHead(429, { "retry-after": "0" });
      res.end(JSON.stringify({ error: { message: "rate limited" } }));
      return;
    }
    if (scenario === "flaky" && n === 1) {
      res.writeHead(502);
      res.end(); // empty body, like the real gateway
      return;
    }
    const steps = scripts[scenario];
    const step = steps[Math.min(n - (scenario === "flaky" ? 2 : 0), steps.length - 1)];
    const message =
      typeof step === "string"
        ? { role: "assistant", content: step }
        : {
            role: "assistant",
            content: null,
            tool_calls: step.map((t, k) => ({
              id: `call_${n}_${k}`,
              type: "function",
              function: { name: t.name, arguments: JSON.stringify(t.args) },
            })),
          };
    res.writeHead(200, { "content-type": "application/json", connection: "close" });
    res.end(
      JSON.stringify({
        choices: [{ message, finish_reason: typeof step === "string" ? "stop" : "tool_calls" }],
        usage: {
          prompt_tokens: 100 + n,
          completion_tokens: 10 + n,
          total_tokens: 110 + 2 * n,
          prompt_tokens_details: { cached_tokens: n * 3 },
        },
      })
    );
  });
});

srv.listen(0, "127.0.0.1", () => {
  process.stdout.write(`PORT ${srv.address().port}\n`);
});
