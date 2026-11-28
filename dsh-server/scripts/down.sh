#!/usr/bin/env bash
# Stop the local demo stack started by up.sh.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
for name in middleware dsh-server decider; do
  pid="$ROOT/var/run/$name.pid"
  if [[ -f "$pid" ]] && kill -0 "$(cat "$pid")" 2>/dev/null; then
    kill "$(cat "$pid")" && echo "$name: stopped"
  fi
  rm -f "$pid"
done
