// Run in the original and patched images with --network none. Compare their stdout. Set
// SKAI_TEST_OPENROUTER=1 to exercise the OpenRouter path inside the patched image.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DshRuntime } from "/app/src/dsh.js";

const openRouter = process.env.SKAI_TEST_OPENROUTER === "1";
const requests = [];
const responseText = "Native fixture reply";
const server = createServer(async (req, res) => {
  if (req.method === "GET") return res.writeHead(404).end();
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks));
  requests.push({ path: req.url, body });
  const events = [
    { type: "message_start", message: { id: "msg_test", type: "message", role: "assistant", content: [], model: body.model, stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0, cache_read_input_tokens: openRouter ? null : 2, cache_creation_input_tokens: openRouter ? null : 0 } } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: responseText } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 4 } },
    { type: "message_stop" },
  ];
  res.writeHead(200, { "content-type": "text/event-stream" }).end(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""));
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const local = `http://127.0.0.1:${server.address().port}`;
let preloadDir;
if (openRouter) {
  // Keep real OpenRouter origin detection; redirect only this fixture's I/O to loopback.
  // This never ships in the service image. The fixture runs with --network none.
  preloadDir = await mkdtemp(join(tmpdir(), "skai-provider-"));
  const preload = join(preloadDir, "fetch.mjs");
  await writeFile(preload, `
const original = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.origin !== 'https://openrouter.ai') return original(input, init);
  const target = ${JSON.stringify(local)} + url.pathname + url.search;
  return original(input instanceof Request ? new Request(target, input) : target, init);
};`);
  process.env.NODE_OPTIONS = `--import=${preload}`;
}
process.env.DSH_INFERENCE_BASE_URL = openRouter ? "https://openrouter.ai/api" : local;
process.env.DEEPSEEK_API_KEY = "fixture-only";
const runtime = new DshRuntime({ dshHome: "/app/var/dsh-home", cwd: "/app/var/agent-workspace" });
assert.equal(runtime.openRouterMessages, openRouter);
assert.equal(runtime.model, openRouter ? "deepseek/deepseek-v4-flash" : "deepseek-flash");
const timer = setTimeout(() => { console.error("Provider fixture timed out"); process.exit(1); }, 20000).unref();
try {
  const reply = await runtime.ask("native-fixture", "Which plans are available?", "SALES");
  assert.equal(reply.text, responseText, reply.error);
  assert.equal(reply.finishReason, "completed");
  assert.equal(requests.length, 1);
  const [{ path, body }] = requests;
  assert.equal(path, openRouter ? "/api/v1/messages" : "/v1/messages");
  assert.equal(body.stream, true);
  assert.equal(body.thinking?.type, openRouter ? "disabled" : "enabled");
  if (openRouter) assert.equal(body.max_tokens, 4096);
  assert.equal(Object.hasOwn(body, "dsh_session_log"), !openRouter);
  assert.equal(Object.hasOwn(body, "dsh_plugin_packages"), !openRouter);
  console.log(JSON.stringify({ path, model: body.model, stream: body.stream, thinking: body.thinking, maxTokens: body.max_tokens, sessionLog: !openRouter, pluginPackages: !openRouter, finishReason: reply.finishReason }));
} finally {
  clearTimeout(timer);
  runtime.stop();
  server.close();
  if (preloadDir) await rm(preloadDir, { recursive: true });
}
