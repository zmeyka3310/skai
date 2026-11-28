#!/usr/bin/env bash
# Watch the bot's DSH sessions in DSH's own Web GUI.
# Runs on the bot's DSH_HOME, so the sessions the agents create are listed there.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DSH_BIN="${DSH_BIN:-/home/zmeyka/.npm/_npx/1e7f6d9597241db0/node_modules/.bin/dsh}"
cd "$ROOT/var/agent-workspace"
exec env DSH_HOME="$ROOT/var/dsh-home" "$DSH_BIN" web --port "${GUI_PORT:-3081}" --host 127.0.0.1 "$@"
