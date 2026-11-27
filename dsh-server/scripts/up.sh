#!/usr/bin/env bash
# Bring the local demo stack up: decider (:8080), DSH-side service (:8099), middleware (:3000).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REPO="$(cd "$ROOT/.." && pwd)"
RUN="$ROOT/var/run"
mkdir -p "$RUN" "$ROOT/var/log"

start() { # name, pid file, command...
  local name="$1" pid="$2"; shift 2
  if [[ -f "$pid" ]] && kill -0 "$(cat "$pid")" 2>/dev/null; then
    echo "$name: already running ($(cat "$pid"))"; return
  fi
  "$@" > "$ROOT/var/log/$name.log" 2>&1 &
  echo $! > "$pid"
  echo "$name: started ($!)"
}

start decider "$RUN/decider.pid" \
  env OMP_NUM_THREADS=6 MKL_NUM_THREADS=6 nice -n 10 \
  "$ROOT/var/venv/bin/python" "$ROOT/decider/server.py" \
  --model-dir "$ROOT/var/models/pplx-decider-flash-v1.3" --port 8080 --device cpu --warm --mode isolated

for _ in $(seq 1 60); do
  curl -sf -m 2 http://127.0.0.1:8080/health > /dev/null && break
  sleep 2
done

start dsh-server "$RUN/dsh-server.pid" node "$ROOT/src/server.js"

if [[ -f "$REPO/middleware/.output/server/index.mjs" ]]; then
  start middleware "$RUN/middleware.pid" \
    env PORT=3000 HOST=127.0.0.1 \
      DSH_BASE_URL=http://127.0.0.1:8099 \
      OPENROUTER_API_KEY=dummy \
      OPENROUTER_DECISIONS_URL=http://127.0.0.1:8080/v1/decisions \
      MIDDLEWARE_COOKIE_SECURE=false \
      MIDDLEWARE_SESSION_DIR="$ROOT/var/mw-sessions" \
      MIDDLEWARE_HISTORY_WINDOW=10 \
      node "$REPO/middleware/.output/server/index.mjs"
else
  echo "middleware: not built (run: cd middleware && npm ci && npm run build)"
fi

echo
echo "console: http://127.0.0.1:8099/"
