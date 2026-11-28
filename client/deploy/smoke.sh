#!/usr/bin/env bash
set -euo pipefail

container=$(docker run --detach --rm --read-only --tmpfs /tmp --cap-drop ALL \
  --security-opt no-new-privileges --publish 127.0.0.1::8080 "${1:?Pass the frontend image tag}")
trap 'docker stop "$container" >/dev/null' EXIT
url="http://$(docker port "$container" 8080/tcp)"

# Публичный путь страницы: /internet, а / и /internet/ редиректят на него.
for path in / /internet/; do
  headers=$(curl --silent --show-error --dump-header - --output /dev/null "$url${path}?demo=1" | tr -d '\r')
  grep -Eq '^HTTP/[^ ]+ 302 ' <<< "$headers"
  grep -Fxi 'Location: /internet?demo=1' <<< "$headers"
done

# Хост-страница — та же, что в локальном стенде (офлайн-копия skynet.ru/internet).
page=$(curl --fail --silent --show-error --retry 10 --retry-all-errors --retry-delay 1 "$url/internet")
grep -F 'Подключить домашний интернет' <<< "$page"
grep -F 'src="/inject.js"' <<< "$page"
grep -F 'window.__SKAI' <<< "$page"

content_type=$(curl --fail --silent --show-error --output /dev/null --write-out '%{content_type}' "$url/inject.js")
[[ "$content_type" == *javascript* ]]

# Ассеты страницы отдаются из образа: картинки, стили, шрифты.
[[ $(curl --silent --show-error --output /dev/null --write-out '%{http_code}' "$url/img/logo.svg") == 200 ]]
asset=$(grep -o '/assets/[^"]*\.css' <<< "$page" | head -1)
[[ -n "$asset" ]]
[[ $(curl --silent --show-error --output /dev/null --write-out '%{http_code}' "$url$asset") == 200 ]]
[[ $(curl --silent --show-error --output /dev/null --write-out '%{http_code}' "$url/webfonts/ProximaNova-Regular.woff2") == 200 ]]

# nginx не проксирует API: /api обслуживает middleware на том же origin через Traefik.
[[ $(curl --silent --show-error --output /dev/null --write-out '%{http_code}' "$url/api/whoami") == 404 ]]

curl --fail --silent --show-error --output /dev/null \
  --referer 'https://example.invalid/smoke-private-marker' "$url/internet?smoke-private-marker"
logs=$(docker logs "$container" 2>&1)
[[ "$logs" != *smoke-private-marker* ]]
echo 'Nginx frontend smoke passed.'
