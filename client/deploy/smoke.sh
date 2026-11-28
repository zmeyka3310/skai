#!/usr/bin/env bash
set -euo pipefail

container=$(docker run --detach --rm --read-only --tmpfs /tmp --cap-drop ALL \
  --security-opt no-new-privileges --publish 127.0.0.1::8080 "${1:?Pass the frontend image tag}")
trap 'docker stop "$container" >/dev/null' EXIT
url="http://$(docker port "$container" 8080/tcp)"

page=$(curl --fail --silent --show-error --retry 10 --retry-all-errors --retry-delay 1 "$url/internet")
grep -F 'src="/inject.js" data-api-base="/api"' <<< "$page"
for path in / /internet/; do
  headers=$(curl --silent --show-error --dump-header - --output /dev/null "$url${path}?demo=1" | tr -d '\r')
  grep -Eq '^HTTP/[^ ]+ 302 ' <<< "$headers"
  grep -Fxi 'Location: /internet?demo=1' <<< "$headers"
done
content_type=$(curl --fail --silent --show-error --output /dev/null --write-out '%{content_type}' "$url/inject.js")
[[ "$content_type" == *javascript* ]]
[[ $(curl --silent --show-error --output /dev/null --write-out '%{http_code}' "$url/api/whoami") == 404 ]]
curl --fail --silent --show-error --output /dev/null \
  --referer 'https://example.invalid/smoke-private-marker' "$url/internet?smoke-private-marker"
logs=$(docker logs "$container" 2>&1)
[[ "$logs" != *smoke-private-marker* ]]
echo 'Nginx frontend smoke passed.'
