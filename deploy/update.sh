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
unset SKAI_IMAGE_PREFIX SKAI_IMAGE_TAG TRAEFIK_ACME_EMAIL DOZZLE_TOKEN SKAI_DEMO_CHAT_ARCHIVE

docker_cli=(docker)
if [[ -f deploy/.watchtower-docker/config.json ]]; then
  docker_cli+=(--config "$PWD/deploy/.watchtower-docker")
fi
compose=("${docker_cli[@]}" compose --env-file .env -f compose.yml -f compose.prod.yml)
select_profiles() {
  profiles=()
  if [[ -f admin/.env ]]; then profiles=(--profile admin); fi
  return 0
}
select_profiles

check_config() {
  local file
  for file in .env middleware/.env dsh-server/.env; do
    [[ -f "$file" && -r "$file" ]] || { echo "Missing or unreadable: $file" >&2; return 1; }
  done

  # Compose parses dotenv and merges service settings. Keep the resolved secrets off stdout/stderr.
  "${compose[@]}" ${profiles[@]+"${profiles[@]}"} --profile autoupdate config --format json 2>/dev/null | python3 -c '
import ipaddress, json, re, sys
from pathlib import Path
from urllib.parse import urlsplit

try:
    services = json.load(sys.stdin)["services"]
except (ValueError, KeyError):
    sys.exit("Compose configuration failed. Check Compose v2 and root .env: SKAI_IMAGE_PREFIX, SKAI_IMAGE_TAG, TRAEFIK_ACME_EMAIL, DOZZLE_TOKEN.")

middleware = services["middleware"].get("environment", {})
dsh = services["dsh"].get("environment", {})
errors = []
voice_dir = Path("var/voice")
if voice_dir.is_dir() and voice_dir.stat().st_mode & 0o077:
    errors.append("Restrict var/voice to its owner (chmod 700 var/voice).")
for path, pattern in [("var/voice/openrouter-key", r"\S+"), ("var/voice/api-token", r"[a-f0-9]{64}")]:
    try:
        secret = Path(path)
        value = secret.read_text().strip() if secret.is_file() and secret.stat().st_mode & 0o004 else ""
    except (OSError, UnicodeError):
        value = ""
    if not re.fullmatch(pattern, value):
        errors.append(f"Missing or invalid secret in {path}; see deploy/README.md#voice.")
if "admin" in services and len(services["admin"].get("environment", {}).get("NUXT_ADMIN_PASSWORD") or "") < 12:
    errors.append("Set NUXT_ADMIN_PASSWORD (at least 12 characters) in admin/.env.")
admin = services.get("admin", {}).get("environment", {})
if admin.get("SKAI_VIEW_DEMO_CONVERSATIONS", admin.get("SKAI_DEMO_CHAT_ARCHIVE")) != "1" and admin.get("SKAI_VIEW_CONVERSATIONS") == "1":
    try:
        networks = (admin.get("SKAI_STAFF_NETWORKS") or "").split(",")
        if any("/" not in value or ipaddress.ip_network(value.strip(), strict=False).prefixlen == 0 for value in networks):
            raise ValueError()
    except ValueError:
        errors.append("Set explicit staff CIDRs in SKAI_STAFF_NETWORKS in admin/.env.")
if dsh.get("SKAI_ARCHIVE_CONVERSATIONS") == "1" and not (dsh.get("DSH_API_TOKEN") or "").strip():
    errors.append("Transcript capture requires matching DSH_API_TOKEN values in middleware/.env and dsh-server/.env.")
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
select_profiles
check_config
echo 'Production configuration passed.'

if ! "${compose[@]}" ${profiles[@]+"${profiles[@]}"} pull --policy always; then
  echo 'Image pull failed; the running stack was not stopped. Check the release tag and registry access.' >&2
  exit 1
fi

trap 'echo "Update failed after shutdown began. Check the error above and rerun the script to start the stack." >&2' ERR
"${compose[@]}" --profile admin --profile autoupdate down
"${compose[@]}" ${profiles[@]+"${profiles[@]}"} up -d --no-build --pull never --wait --wait-timeout 120
echo 'Production stack started.'
