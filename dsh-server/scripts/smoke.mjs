#!/usr/bin/env node
/** Smoke-test one mode runtime: initialize, one query, print the answer. */
import { DshRuntime } from "../src/dsh.js";

const mode = process.argv[2] ?? "SALES";
const text = process.argv[3] ?? "Здравствуйте, хочу подключить интернет";
const profiles = { SALES: "skai-sales", TECH_SUPPORT: "skai-tech", BILLING: "skai-billing" };
const runtime = new DshRuntime({
  profile: profiles[mode],
  dshHome: new URL("../var/dsh-home", import.meta.url).pathname,
  cwd: new URL("../var/agent-workspace", import.meta.url).pathname,
});
const started = Date.now();
await runtime.start();
process.stderr.write(`initialized in ${Date.now() - started}ms\n`);
const turn = await runtime.ask(`smoke:${Date.now()}`, text);
console.log(JSON.stringify(turn, null, 2));
runtime.stop();
