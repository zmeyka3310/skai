#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."

export SKAI_IMAGE_PREFIX=example.invalid/skai SKAI_IMAGE_TAG=showcase
export DOZZLE_TOKEN=synthetic-test TRAEFIK_ACME_EMAIL=test@example.invalid

check() {
  local expected=$1
  shift
  docker compose --env-file /dev/null -f compose.yml "$@" config --no-env-resolution --format json |
    node -e 'const services = JSON.parse(require("node:fs").readFileSync(0)).services;
      for (const service of ["middleware", "dsh"])
        require("node:assert/strict").equal(services[service].environment.SKAI_LIVE_CHAT_PHOTOS, process.argv[1], service);' "$expected"
}

unset SKAI_LIVE_CHAT_PHOTOS
check 1
check 0 -f compose.prod.yml
export SKAI_LIVE_CHAT_PHOTOS=0
check 0
export SKAI_LIVE_CHAT_PHOTOS=1
check 1 -f compose.prod.yml
