#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
case "${1:-}" in
  ''|--check) [[ $# -le 1 ]] || { echo 'Usage: bash deploy/update.sh [--check]' >&2; exit 2; } ;;
  *) echo 'Usage: bash deploy/update.sh [--check]' >&2; exit 2 ;;
esac

for tool in docker python3; do
  command -v "$tool" >/dev/null || { echo "Required command not found: $tool" >&2; exit 1; }
done

# Require these settings from the VPS .env, not from an inherited shell variable.
unset SKAI_IMAGE_PREFIX SKAI_IMAGE_TAG TRAEFIK_ACME_EMAIL DOZZLE_TOKEN

docker_cli=(docker)
if [[ -f deploy/.watchtower-docker/config.json ]]; then
  docker_cli+=(--config "$PWD/deploy/.watchtower-docker")
fi
compose=("${docker_cli[@]}" compose --env-file .env -f compose.yml -f compose.prod.yml)

check_config() {
  local file
  for file in .env middleware/.env dsh-server/.env; do
    [[ -f "$file" && -r "$file" ]] || { echo "Missing or unreadable: $file" >&2; return 1; }
  done

  # Compose parses dotenv and merges service settings. Keep the resolved secrets off stdout/stderr.
  "${compose[@]}" --profile autoupdate config --format json 2>/dev/null | python3 -c '
import json, re, sys
from urllib.parse import urlsplit

try:
    services = json.load(sys.stdin)["services"]
except (ValueError, KeyError):
    sys.exit("Compose configuration failed. Check Compose v2 and root .env: SKAI_IMAGE_PREFIX, SKAI_IMAGE_TAG, TRAEFIK_ACME_EMAIL, DOZZLE_TOKEN.")

middleware = services["middleware"].get("environment", {})
dsh = services["dsh"].get("environment", {})
errors = []
for source, key, env in [("middleware/.env", "OPENROUTER_API_KEY", middleware),
                         ("dsh-server/.env", "DEEPSEEK_API_KEY", dsh)]:
    if not (env.get(key) or "").strip():
        errors.append(f"Set {key} in {source}.")
try:
    decider = urlsplit(dsh.get("DECIDER_URL") or "")
    openrouter = (decider.scheme == "https" and decider.hostname == "openrouter.ai"
                  and decider.port in (None, 443))
except ValueError:
    errors.append("Set a valid DECIDER_URL in dsh-server/.env.")
    openrouter = False
if openrouter and not (dsh.get("DECIDER_API_KEY") or dsh.get("OPENROUTER_API_KEY") or "").strip():
    errors.append("Set DECIDER_API_KEY or OPENROUTER_API_KEY in dsh-server/.env for the OpenRouter decider.")
if (middleware.get("DSH_API_TOKEN") or "") != (dsh.get("DSH_API_TOKEN") or ""):
    errors.append("DSH_API_TOKEN must match in middleware/.env and dsh-server/.env, or be unset in both.")
rule = services["dozzle"]["labels"]["traefik.http.routers.skai-dozzle.rule"]
if not re.search(r"Header\(`X-Dozzle-Token`, `[0-9a-f]{64}`\)$", rule):
    errors.append("Set DOZZLE_TOKEN in .env using openssl rand -hex 32.")
if errors:
    sys.exit("\n".join(errors))
'
}

if [[ "${1:-}" == --check ]]; then
  check_config
  echo 'Production configuration passed.'
  exit 0
fi

if [[ -n "$(git status --porcelain)" ]]; then
  echo 'The checkout is not clean; commit or move local changes before updating.' >&2
  exit 1
fi
git rev-parse --abbrev-ref '@{upstream}' >/dev/null
"${docker_cli[@]}" info >/dev/null

git pull --rebase
check_config
echo 'Production configuration passed.'

trap 'echo "Update failed after shutdown began. Check the error above and rerun the script to start the stack." >&2' ERR
"${compose[@]}" --profile autoupdate down
"${compose[@]}" up -d --no-build --pull always
echo 'Production stack started.'
