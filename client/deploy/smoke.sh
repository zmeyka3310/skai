#!/usr/bin/env bash
set -euo pipefail

image="${1:?Pass the frontend image tag}"
container=$(docker run --detach --rm --read-only --tmpfs /tmp --cap-drop ALL \
  --security-opt no-new-privileges --publish 127.0.0.1::8080 "$image")

cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then
    echo '--- container logs ---' >&2
    docker logs "$container" >&2 || true
  fi
  docker stop "$container" >/dev/null 2>&1 || true
  exit "$status"
}
trap cleanup EXIT

url="http://$(docker port "$container" 8080/tcp)"

# nginx поднимается не мгновенно, а docker уже пробросил порт: ждём готовности,
# иначе первый запрос получает «connection reset» и тест падает не по делу.
curl --fail --silent --show-error --retry 30 --retry-delay 1 \
  --retry-all-errors --retry-connrefused --output /dev/null "$url/inject.js"

req() {
  curl --fail --silent --show-error --retry 5 --retry-delay 1 \
    --retry-all-errors --retry-connrefused "$@"
}

# Публичный путь страницы: /internet, а / и /internet/ редиректят на него.
for path in / /internet/; do
  headers=$(req --dump-header - --output /dev/null "$url${path}?demo=1" | tr -d '\r')
  grep -Eq '^HTTP/[^ ]+ 302 ' <<< "$headers"
  grep -Fxi 'Location: /internet?demo=1' <<< "$headers"
done

# Хост-страница — та же, что в локальном стенде (офлайн-копия skynet.ru/internet).
page=$(req "$url/internet")
grep -qF 'Подключить домашний интернет' <<< "$page"
grep -qF 'src="/inject.js"' <<< "$page"
grep -qF 'window.__SKAI' <<< "$page"

content_type=$(req --output /dev/null --write-out '%{content_type}' "$url/inject.js")
[[ "$content_type" == *javascript* ]]

# Ассеты страницы отдаются из образа: картинки, стили, шрифты.
[[ $(req --output /dev/null --write-out '%{http_code}' "$url/img/logo.svg") == 200 ]]
asset=$(grep -o '/assets/[^"]*\.css' <<< "$page" | head -1)
[[ -n "$asset" ]]
[[ $(req --output /dev/null --write-out '%{http_code}' "$url$asset") == 200 ]]
[[ $(req --output /dev/null --write-out '%{http_code}' "$url/webfonts/ProximaNova-Regular.woff2") == 200 ]]

# nginx не проксирует API: /api обслуживает middleware на том же origin через Traefik.
[[ $(curl --silent --show-error --retry 5 --retry-delay 1 --retry-all-errors --retry-connrefused \
  --output /dev/null --write-out '%{http_code}' "$url/api/whoami") == 404 ]]

req --output /dev/null --referer 'https://example.invalid/smoke-private-marker' "$url/internet?smoke-private-marker"
logs=$(docker logs "$container" 2>&1)
[[ "$logs" != *smoke-private-marker* ]]
echo 'Nginx frontend smoke passed.'
