#!/usr/bin/env bash
set -euo pipefail

fixture=$(mktemp -d)
trap 'rm -r "$fixture"' EXIT
mkdir -p "$fixture"/{bin,deploy,middleware,dsh-server,admin,var}
mkdir -m 700 "$fixture/var/voice"
cp "$(dirname "${BASH_SOURCE[0]}")/update.sh" "$fixture/deploy/"
cd "$fixture"
touch .env middleware/.env dsh-server/.env admin/.env
printf '%s\n' offline-fixture > var/voice/openrouter-key
printf '%064d\n' 0 > var/voice/api-token
chmod 0444 var/voice/*

cat > bin/git <<'SH'
#!/usr/bin/env bash
case "$*" in
  'status --porcelain'|'rev-parse --abbrev-ref @{upstream}'|'pull --rebase') exit 0 ;;
  *) exit 2 ;;
esac
SH
cat > bin/docker <<'SH'
#!/usr/bin/env bash
case "$1" in
  info) exit 0 ;;
  compose) ;;
  *) exit 2 ;;
esac
printf '%s\n' "$*" >> "$DOCKER_CALLS"
case " $* " in
  *' config '*)
    printf '%s' '{"services":{"middleware":{"environment":{"OPENROUTER_API_KEY":"fixture"}},"dsh":{"environment":{"DEEPSEEK_API_KEY":"fixture"}},"admin":{"environment":{"NUXT_ADMIN_PASSWORD":"synthetic-password"}},"dozzle":{"labels":{"traefik.http.routers.skai-dozzle.rule":"Header(`X-Dozzle-Token`, `0000000000000000000000000000000000000000000000000000000000000000`)"}}}}'
    ;;
  *' pull --policy always '*) exit "$FIXTURE_PULL_STATUS" ;;
  *' down '*|*' up -d --no-build --pull never '*) exit 0 ;;
  *) exit 2 ;;
esac
SH
chmod +x bin/*
export PATH="$fixture/bin:$PATH" DOCKER_CALLS="$fixture/docker.calls" COMPOSE_PROFILES=autoupdate

prefix='compose --env-file .env -f compose.yml -f compose.prod.yml --profile admin'
export FIXTURE_PULL_STATUS=1
if bash deploy/update.sh > output 2>&1; then
  echo 'Expected image pull failure' >&2
  exit 1
fi
grep -F 'the running stack was not stopped' output
diff -u <(printf '%s\n' "$prefix --profile autoupdate config --format json" "$prefix pull --policy always") "$DOCKER_CALLS"

: > "$DOCKER_CALLS"
export FIXTURE_PULL_STATUS=0
bash deploy/update.sh
diff -u <(printf '%s\n' "$prefix --profile autoupdate config --format json" "$prefix pull --policy always" \
  "$prefix --profile autoupdate down" "$prefix up -d --no-build --pull never --wait --wait-timeout 120") "$DOCKER_CALLS"
echo 'Update ordering passed.'
