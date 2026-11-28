#!/usr/bin/env node
/**
 * Create the DSH_HOME used by dsh-server: three mode profiles over the shipped SDK bundle,
 * each with the local `skai-mode` bundle and its own mode/apiBase config.
 *
 *   node dsh-server/scripts/bootstrap.mjs
 */
import { mkdir, readFile, symlink, writeFile, access } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const HOME = join(ROOT, "var", "dsh-home");
const DSH_ROOT = process.env.DSH_ROOT ?? "/home/zmeyka/.npm/_npx/1e7f6d9597241db0/node_modules/@deepseek-ai";
const PROFILE_PLUGIN = join(ROOT, "mode-plugin");
const PROFILES = [["skai"]];

const exists = (path) => access(path).then(() => true, () => false);

async function link(target, path) {
  if (await exists(path)) return;
  await mkdir(dirname(path), { recursive: true });
  await symlink(target, path, "dir");
}

await mkdir(join(ROOT, "var", "agent-workspace"), { recursive: true });

// The plugin imports defineTool from the DSH installation, so it needs that resolution root.
await link(DSH_ROOT, join(PROFILE_PLUGIN, "node_modules", "@deepseek-ai"));

// Model credentials live in the user's DSH home; this deployment only borrows them.
const userHome = process.env.USER_DSH_HOME ?? join(homedir(), ".dsh");
if (await exists(join(userHome, "llm-deepseek"))) await link(join(userHome, "llm-deepseek"), join(HOME, "llm-deepseek"));

for (const [profile] of PROFILES) {
  const dir = join(HOME, "profiles", profile);
  await mkdir(dir, { recursive: true });
  await link(PROFILE_PLUGIN, join(dir, "node_modules", "skai-mode"));
  await writeFile(
    join(dir, "package.json"),
    `${JSON.stringify(
      {
        name: `dsh-profile-${profile}`,
        private: true,
        dependencies: {},
        dsh: { profile: { bundles: ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-sdk-app", "skai-mode"] } },
      },
      null,
      2,
    )}\n`,
  );
  await writeFile(join(dir, "cordis.yml"), "# composed profile: bundles in package.json order\n[]\n");

  // The bot needs the model loop and our bundle, not the coding agent's toolbox, skills, workspace
  // instructions (AGENTS.md), slash commands, subagents, schedules or presenter. Every such row is
  // disabled here so its prompt text never reaches the bot's context.
  const DISABLED = [
    "agent-instructions", "skill", "skill-filesystem", "skill-office", "tool-skill", "commands",
    "command-compact", "command-feedback", "command-goal", "plan-mode", "goal", "goal-round-driver",
    "subagent", "agent-team", "subagent-spawn-in-process", "subagent-fork-in-process", "tool-subagent",
    "tool-subagent-control", "tool-subagent-fork", "tool-agent-team", "ptc-runtime", "workflow-ptc",
    "tool-workflow", "tool-bash", "tool-pwsh", "tool-jobs", "tool-fs", "tool-fs-search",
    "tool-working-directory", "tool-plugin-manager", "tool-todo", "tool-goal", "tool-web",
    "web-search-deepseek", "web-deepseek-api", "web-fetch-http", "tool-schedule", "tool-ask-user",
    "tool-office", "office-kit", "workspace-dependencies", "tool-result-pruner", "repeat-tool-reminder",
    "session-title-llm", "mcp-resources", "present", "file-reference-local",
    "deliverable-file-references", "config-editor", "remote-access",
  ];
  const patch = [
    "- id: skai-mode",
    "  name: skai-mode",
    "  config:",
    "    apiBase: http://127.0.0.1:8099",
    ...DISABLED.flatMap((id) => [`- id: ${id}`, "  disabled: true"]),
    // Evaluated by DSH at runtime, not at image build time. Local persistence is separate.
    ...["session-log-deepseek", "plugin-package-inventory-deepseek"].flatMap((id) => [
      `- id: ${id}`,
      `  disabled: !!js "process.env.SKAI_OPENROUTER_MESSAGES === '1'"`,
    ]),
  ].join("\n");
  await writeFile(join(dir, "cordis.patch.yml"), `${patch}\n`);
  process.stderr.write(`profile ${profile} ready\n`);
}

process.stderr.write(`DSH_HOME ready: ${HOME}\n`);
