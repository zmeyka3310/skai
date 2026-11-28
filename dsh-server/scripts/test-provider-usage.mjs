// Run in the built image: the fixture exercises the actual installed usage parser.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

const bundle = await readFile(join(process.env.DSH_ROOT, "dsh-llm-deepseek/lib/index.js"), "utf8");
const parser = bundle.match(/^function updateUsage\(usage, raw\) \{[\s\S]*?^\}/m)?.[0];
assert.ok(parser, "installed DSH usage parser not found");
const update = (openRouter) => new Function("process", "object", "malformed", `${parser}; return updateUsage;`)(
  { env: { SKAI_OPENROUTER_MESSAGES: openRouter ? "1" : "0" } },
  (value) => value,
  (message) => { throw new Error(message); },
);

test("OpenRouter message_start and message_delta usage preserve reported counts", () => {
  const parse = update(true);
  const usage = {};
  parse(usage, { input_tokens: 12, output_tokens: 0, cache_read_input_tokens: null, cache_creation_input_tokens: null });
  assert.deepEqual(usage, { inputTokens: 12, outputTokens: 0 });
  parse(usage, { output_tokens: 7, cache_read_input_tokens: 8, cache_creation_input_tokens: 0 });
  parse(usage, { cache_read_input_tokens: null, cache_creation_input_tokens: null });
  assert.deepEqual(usage, { inputTokens: 12, outputTokens: 7, cacheReadTokens: 8, cacheWriteTokens: 0 });
});

test("native DeepSeek still accepts numeric counts and rejects null", () => {
  const parse = update(false);
  const usage = {};
  parse(usage, { input_tokens: 12, output_tokens: 7, cache_read_input_tokens: 8, cache_creation_input_tokens: 0 });
  assert.deepEqual(usage, { inputTokens: 12, outputTokens: 7, cacheReadTokens: 8, cacheWriteTokens: 0 });
  assert.throws(() => parse(usage, { cache_read_input_tokens: null }), /invalid cache_read_input_tokens/);
  assert.throws(() => parse(usage, { cache_creation_input_tokens: null }), /invalid cache_creation_input_tokens/);
});

test("OpenRouter still rejects invalid counts and null required counters", () => {
  const parse = update(true);
  for (const field of ["cache_read_input_tokens", "cache_creation_input_tokens"]) {
    for (const value of ["0", -1, 0.5, false]) {
      assert.throws(() => parse({}, { [field]: value }), new RegExp(`invalid ${field}`));
    }
  }
  for (const field of ["input_tokens", "output_tokens"]) {
    assert.throws(() => parse({}, { [field]: null }), new RegExp(`invalid ${field}`));
  }
});
