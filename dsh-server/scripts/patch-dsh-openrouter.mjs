// Temporary compatibility patch for the bundled Messages adapter in DSH 0.2.2-rc.5.
// Refuse to build if the target changed; reevaluate this patch on every DSH upgrade.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const file = join(process.env.DSH_ROOT, "dsh-llm-deepseek", "lib", "index.js");
const code = await readFile(file, "utf8");
const before = 'function updateUsage(usage, raw) {\n\tconst fields = object(raw);\n\tfor (const [wire, local] of Object.entries({\n\t\tinput_tokens: "inputTokens",\n\t\toutput_tokens: "outputTokens",\n\t\tcache_read_input_tokens: "cacheReadTokens",\n\t\tcache_creation_input_tokens: "cacheWriteTokens"\n\t})) {\n\t\tconst value = fields[wire];\n\t\tif (value === void 0) continue;\n\t\tif (!Number.isSafeInteger(value) || value < 0) return malformed(`invalid ${wire}`);\n\t\tusage[local] = value;\n\t}\n}';
const after = before.replace("if (value === void 0) continue;", `if (value === void 0 || (
			process.env.SKAI_OPENROUTER_MESSAGES === "1" && value === null &&
			(wire === "cache_read_input_tokens" || wire === "cache_creation_input_tokens")
		)) continue;`);
if (code.split(before).length !== 2) throw new Error("Pinned DSH Messages usage parser changed; review the OpenRouter patch");
await writeFile(file, code.replace(before, after));
