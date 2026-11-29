# VPS deployment: GHCR + Watchtower

On pushes to `main` (or manual runs on `main`), GitHub Actions tests middleware, admin, chat frontend, and voice, then publishes the `-middleware`, `-dsh`, `-admin`, `-frontend`, `-voice`, and `-voice-demo` images for Linux `amd64` and `arm64`, with the full commit SHA as the build tag. A separate job updates `latest` only after all images publish. Set `SKAI_PROMOTE_DEPLOY=true` to also update the rolling `deploy` tags used by Watchtower. Validate the real DSH runtime on staging before enabling promotion.

## First deploy

On the VPS, install Docker Engine with the current Compose v2 plugin. Point the `skai.hudalla.dev` A record at the VPS (and its AAAA record only if IPv6 works). Allow inbound TCP 80 and 443 and make sure no other proxy is using them. Production Compose starts Traefik and creates its ingress network; no separate proxy or network setup is needed. Traefik redirects HTTP to HTTPS and obtains and renews the Let's Encrypt certificate using HTTP-01 on port 80. Copy `compose.yml`, `compose.prod.yml`, and this guide to the VPS. Run the commands below from the directory containing `compose.yml`.

- In the root `.env`, set `SKAI_IMAGE_PREFIX=ghcr.io/<owner>/<repo>` (lowercase) and `TRAEFIK_ACME_EMAIL` to your Let's Encrypt contact email. The production domain defaults to `skai.hudalla.dev`; set `SKAI_DOMAIN` only to use a different DNS name. For staging, set `SKAI_IMAGE_TAG=<full commit SHA>`; for auto-updates use `SKAI_IMAGE_TAG=deploy` after promotion is enabled and all tags exist.
- The base Compose file records synthetic hackathon transcripts by default. The production override used by `deploy/update.sh` turns this off by default. Do not enable demo capture on deployments that serve real subscribers.
- Put `OPENROUTER_API_KEY` and any other app runtime settings in `middleware/.env` on the VPS. Restrict access to both env files. Docker administrators can inspect container environment variables; keep those accounts trusted.
- Set up the two [voice secrets](#voice) before starting the stack or running the update script.
- For Dsh agent turns, set `DEEPSEEK_API_KEY` in `dsh-server/.env`. For the default DeepSeek endpoint, use a DeepSeek key. To run the agent through OpenRouter, set `DSH_INFERENCE_BASE_URL=https://openrouter.ai/api` and use an OpenRouter key in `DEEPSEEK_API_KEY`. This setting does not change either classifier.
- For Dsh’s internal decider, set `DECIDER_URL` to a reachable private decider or `https://openrouter.ai/api/alpha/decisions`. The OpenRouter endpoint also requires `DECIDER_API_KEY` (or `OPENROUTER_API_KEY`) **in `dsh-server/.env`**. The Python decider and model weights are not bundled. Without a reachable decider, Dsh falls back to the agent. See [Dsh configuration](../dsh-server/README.md) for optional model, timeout, and health-check overrides.
- If setting `DSH_API_TOKEN`, use the same value in both service env files. Keep `dsh-server/.env` private too.
- Create the registry config directory with `install -d -m 0700 deploy/.watchtower-docker`. For private GHCR packages, authenticate as a user with package read access and a classic PAT scoped to `read:packages`: use `docker --config "$PWD/deploy/.watchtower-docker" login ghcr.io -u <github-user> --password-stdin`, providing the PAT on stdin. Use a dedicated config without a host-only credential helper so Watchtower can read it too. For public packages, no login is needed.

```sh
docker --config "$PWD/deploy/.watchtower-docker" compose -f compose.yml -f compose.prod.yml up -d --no-build --pull always --wait --wait-timeout 120
curl --fail --silent --show-error --output /dev/null https://skai.hudalla.dev/internet
curl --fail --silent --show-error --output /dev/null https://skai.hudalla.dev/inject.js
curl --fail --silent --show-error --output /dev/null --write-out '%{http_code}\n' https://skai.hudalla.dev/api/whoami
```

The API smoke check should print `204`. If the certificate isn't ready yet, check `docker compose -f compose.yml -f compose.prod.yml logs traefik` and retry. Open `https://skai.hudalla.dev/internet` to use the live chat widget. Traefik routes `/internet`, `/inject.js` and the page's asset prefixes (`/assets/`, `/img/`, `/webfonts/`, `/js/`, `/data/`) to Nginx; `/` and `/internet/` redirect to `/internet`. Any other path on the same host is served by the same page through a catch-all router with priority 1, so links inside the offline copy do not 404; `/api` stays on middleware and `/admin`, `/dozzle` keep their own routers (their rule priority is higher). The `/api` path still goes directly to middleware on the same origin. Dsh is reachable by middleware at `http://dsh:8099`, with outbound internet access and no host port or Traefik route. Named volumes preserve middleware sessions and the ACME account and certificates across container replacement. Before applying the updated Compose files, make sure the `-frontend` image exists for the selected `SKAI_IMAGE_TAG`.

When updating an install that served the chat at `/`, stop Watchtower **before** promoting this release to the rolling `deploy` tags:

```sh
docker compose -f compose.yml -f compose.prod.yml --profile autoupdate stop watchtower
```

Pin `SKAI_IMAGE_TAG` to the full published SHA of the new release, then apply both Compose files from that same release using the deploy command above. The new image with old routing makes `/` redirect to an unrouted URL; the old image with new routing returns `404` at `/internet`. After deploying, confirm both aliases return `302` and the relative `Location: /internet?check=1`:

```sh
for path in / /internet/; do
  headers=$(curl --silent --show-error --dump-header - --output /dev/null "https://skai.hudalla.dev${path}?check=1") || exit 1
  printf '%s\n' "$headers" | tr -d '\r' | grep -Eq '^HTTP/[^ ]+ 302([[:space:]]|$)' || exit 1
  printf '%s\n' "$headers" | tr -d '\r' | grep -Fxi 'Location: /internet?check=1' || exit 1
done
```

Resume Watchtower only after the new routing passes smoke checks and the rolling tags are ready. To roll back to the old `/` route, use both Compose files and the pinned image SHA from the older release together.

### Voice

Before first deploy or upgrade, create the git-ignored directory `install -d -m 0700 var/voice`. As the deployment user, create `var/voice/openrouter-key` with a dedicated, spend-capped OpenRouter key; enter it into the file privately, not on the command line. Create `var/voice/api-token` with `(umask 077; set -C; openssl rand -hex 32 > var/voice/api-token)` (this refuses to overwrite an existing token). Run `chmod 0444 var/voice/openrouter-key var/voice/api-token` so the non-root container can read the mounted files; keep the parent directory at `0700` so other host users cannot reach them. The demo mounts only the API token, never the provider key. Compose file-backed secrets survive container updates; recreate `voice` and `voice-demo` together after rotating the token.

Deploy using a SHA that has both new images published. If the former standalone demo stack is still running on this host, stop it using `docker compose -p skai-voice-demo -f /path/to/old/demo.compose.yml down` with its previous checkout, before discarding that file. There is no persistent call state to migrate.

Smoke-test the public routes without spending provider credits:

```sh
base=https://skai.hudalla.dev # change if using SKAI_DOMAIN
curl -fsSL -o /dev/null "$base/voice-demo"
curl -fsS -o /dev/null "$base/voice-demo/app.mjs"
test "$(curl -sS -o /dev/null -w '%{http_code}' "$base/voice-api/health")" = 204
test "$(curl -sS -o /dev/null -w '%{http_code}' -X POST "$base/voice-api/speak")" = 401
```

`/voice-api/transcribe` and `/voice-api/speak` take `Authorization: Bearer <token from var/voice/api-token>`; do not put the token in browser code. The anonymous browser demo at `/voice-demo/` has its own call limits. To verify microphone and audio streaming, run the [synthetic browser call](../voice/README.md#run-a-call); that step uses live providers. Use `docker compose -f compose.yml -f compose.prod.yml logs voice voice-demo traefik` to troubleshoot startup. To roll back to a pre-voice release, stop and remove `voice-demo` and `voice` using the current Compose files before switching files and pinning the older SHA.

### Live widget check

The frontend image serves the same SkyNet page as the local stand and a bundle built by
`npm run build`, i.e. **without** the demo engine: the widget talks to `/api` only. After
deploying, open `https://<domain>/internet`, send a message and confirm the answer comes
from the agent (an HTTP 200 `application/x-protobuf` reply from `/api/sendMessage`), not
from local fixtures. `?demo=1` is a stand-only switch and does nothing in the published
bundle.

### Admin dashboard

**Connection requests and visits:** DSH stores the current records in `requests.sqlite` on the dedicated `dsh-crm` volume. Admin mounts it read-only; sign in, open **Заявки и визиты**, and use **Обновить** to see recent changes. A CRM reader can use a read-only SQLite connection to the `requests` table, ordered by `updated_at, id`. Slot dates and times are Moscow local time; creation/update timestamps are UTC. Apply a private backup and retention policy to this volume. Use synthetic contacts on the demo stand. Old counts are not imported. The register does not contact a dispatch service.

**Инциденты:** staff can open a confirmed outage for a building or promote a specific user report. New incidents have no expiry. **Завершить аварию** records the actual finish time and immediately removes the outage from agent lookups. DSH commits the lifecycle and report links to `outages.json` on `dsh-state` before acknowledgement. Reports persist separately in `incident-reports.sqlite` on that volume. Back up the private state volume. Admin and DSH run as the same container UID; only they mount `incident-socket` (read-only on admin), containing `SKAI_INCIDENT_SOCKET`. The socket accepts only desk reads and staff incident actions.

Run one DSH instance per state volume: `outage-writer.sqlite` holds a lifetime SQLite lock so two instances cannot serve different snapshots. A crash releases the lock; the next DSH reclaims its stale socket. Keep both volumes on a local filesystem supporting SQLite locking and Unix sockets.

1. Copy [`admin/.env.example`](../admin/.env.example) to `admin/.env`, restrict it with `chmod 600 admin/.env`, and set `NUXT_ADMIN_PASSWORD` (at least 12 characters, no default). The update script enables the admin profile when this file exists. For manual deploy, add `--profile admin` to the production Compose command above.
2. Open `https://<domain>/admin/`. The browser uses the same-origin WebSocket `/admin/api/updates` through the existing Traefik admin route; the socket sends change signals, and the dashboard fetches the updated snapshot. DSH writes only allowlisted analytics data to `dsh-analytics`; admin mounts it read-only, does not join the DSH backend network, and never mounts `dsh-state`. A pre-volume DSH container's history is not migrated: back up any required private state securely **before** recreating it. Analytics starts at deployment; apply your retention and backup policy to these volumes.
3. **Staged network demo only:** set `NUXT_DEMO=1` in `admin/.env` and `SKAI_ADMIN_DEMO_SIGNAL=1` in `dsh-server/.env` and recreate both services. Through the widget or browser call simulator, report **«На Невском проспекте, дом 28, квартира 17, не работает интернет»** (use a fictional apartment). When the assistant looks up that address with a flat number in a qualifying turn, the dashboard displays a demo alert on Overview. It expires after two hours, is isolated from live data, and never goes to SkyNet. DSH suspends real signal collection while the demo switch is on. Unset both switches and recreate both services to return to live mode.

To preview the synthetic dashboard locally without a DSH runtime, from `admin/` run `npm ci`, create `admin/.env` as above with `NUXT_DEMO=1` and `NUXT_SECURE_COOKIE=0`, then run `npm run dev -- --host 127.0.0.1`. Open `http://127.0.0.1:3000/admin/`. The staged voice alert itself needs the DSH service and shared volume.

**Internal transcript PoC:** set `SKAI_ARCHIVE_CONVERSATIONS=1` in `dsh-server/.env`, and configure a matching, strong `DSH_API_TOKEN` in both `middleware/.env` and `dsh-server/.env`. In `admin/.env` set `SKAI_VIEW_CONVERSATIONS=1` and `SKAI_STAFF_NETWORKS` to the comma-separated staff/VPN client CIDRs as seen by Traefik; no CIDRs means no staff transcript access. Recreate the affected services. Production Compose puts admin and Traefik on a dedicated internal network and trusts forwarded identity only from Traefik's assigned address; if its subnet conflicts with an existing network, update the subnet, proxy address and `SKAI_ADMIN_PROXY_PEERS` together. Keep Traefik's insecure forwarded-header trust disabled and never publish the admin container port.

**Hackathon transcript archive (synthetic data only):** the base Compose stack records without an admin dashboard, admin login, staff CIDR, or new token. For a synthetic VPS using the production override, set `SKAI_DEMO_CHAT_ARCHIVE=1` in the root `.env` to enable recording and default viewing. Sign in with the existing password and open **Диалоги**; no separate viewing flag is required. This selects only the `demo-conversations` volume, not the staff archive. Set `SKAI_VIEW_DEMO_CONVERSATIONS=0` in `admin/.env` to hide demo transcripts without stopping capture, or `1` to view existing demo records even if capture is stopped. Turning recording off does not delete records. `NUXT_DEMO` does not sanitize transcripts.

Demo recording covers valid, session-bound submissions to middleware, including classifier rejections and upstream failures. It also covers native DSH protobuf voice turns. A turn with no assistant response has an empty reply. Invalid or unauthenticated widget requests, debug endpoints, raw audio, attachments, and historical messages are not archived. Staff recording still covers successful authenticated DSH turns only. Neither archive volume expires automatically; protect the volumes and backups and remove records manually when needed.

### Log viewer

Before running production Compose, generate a random token with `openssl rand -hex 32` and set `DOZZLE_TOKEN` in the root `.env`. Dozzle is available at `https://skai.hudalla.dev/dozzle/` only when the request includes `X-Dozzle-Token` with that exact value. Requests with a missing or incorrect token get `404`. To use the UI, configure your browser or a local proxy to add the header to **every** request under `/dozzle/`, including assets and live log streams. Do not put the token in a URL or send it to other paths.

Dozzle has no published port and only joins a private network shared with Traefik. Its UI is filtered to the Skai Compose project, and container actions and shell access are disabled. The token is visible to Docker administrators through the Traefik routing label; avoid sharing rendered Compose output. A read-only Docker socket mount does not restrict which API calls the socket accepts, so keep the container and Docker host trusted. To rotate the token, edit `.env` and reapply production Compose.

Once the app runs on the `deploy` tags, enable the optional `autoupdate` profile. Without it, the first-deploy command starts Traefik, frontend, middleware, Dsh, voice, the voice demo and Dozzle, but not Watchtower.

If you already started the old standalone `skai-watchtower` Compose project, run `down` with its original Compose file before enabling this profile to avoid running two updaters.

```sh
docker --config "$PWD/deploy/.watchtower-docker" compose -f compose.yml -f compose.prod.yml --profile autoupdate up -d --no-build
docker compose -f compose.yml -f compose.prod.yml --profile autoupdate logs -f watchtower
```

Watchtower polls every five minutes and updates only opted-in Skai containers. Its Docker socket access is effectively host admin access; do not expose the socket or Watchtower to the network. Tags are promoted separately, and Watchtower updates containers independently, so keep adjacent releases wire-compatible. If promotion fails halfway through, retry only if no newer release has been published; rerunning an older workflow can move the rolling tags back. Alternatively, pin the stack to a known-good SHA. Watchtower only updates images; changes to Compose, routing, or VPS settings must be applied manually.

## Rollback and removal

Stop Watchtower with `docker compose -f compose.yml -f compose.prod.yml --profile autoupdate stop watchtower`. Omitting the profile from a later `up` does not stop an already-running Watchtower. Set `SKAI_IMAGE_TAG` in the root `.env` to the previous known-good commit SHA and rerun the app deploy and smoke check. Return to `deploy` and enable the profile again only when ready to resume updates. To remove the stack, run `docker compose -f compose.yml -f compose.prod.yml --profile autoupdate down`; don't use `down -v` unless you intend to delete sessions and ACME state.

If rolling back to before the frontend image existed, run `docker compose -f compose.yml -f compose.prod.yml stop frontend` with the current files, then use both Compose files from the older release along with its SHA. The frontend smoke checks do not apply to those releases.

## Photo uploads in chat

Photo attachments are enabled by default in production: `SKAI_LIVE_CHAT_PHOTOS` defaults to `1`
for both `middleware` and `dsh`. The widget shows a paperclip next to the input only when
middleware advertises the capability in `GET /api/whoami` (`X-Skai-Chat-Photos: 1`); without the
header the button is hidden even though the bundle supports it.

- The client re-encodes the chosen image to JPEG (≤ 900 KiB, original metadata dropped), does not
  ask for a separate consent checkbox (ADR-0021), and sends the caption in `IngressMessage.text`
  and the photo in `IngressMessage.media`.
- Dsh validates the JPEG magic and size, then passes the image to the agent. With the flag off,
  middleware rejects media with `409`.

Disable uploads per install (for example, to keep photos out of the demo):

```sh
# root .env
SKAI_LIVE_CHAT_PHOTOS=0
# recreate both services so the flag reaches middleware and dsh
docker compose -f compose.yml -f compose.prod.yml up -d middleware dsh
```

Verify after deploying:

```sh
curl -si https://skai.hudalla.dev/api/whoami | grep -i x-skai-chat-photos   # expect: x-skai-chat-photos: 1
```

If the header is missing, either the value is `0` or the running middleware image predates the
flag; pin `SKAI_IMAGE_TAG` to a release that includes it and recreate the services.

## Update the VPS checkout

Run `bash deploy/update.sh` from a clean Git checkout on the VPS with an upstream branch, Docker Compose v2, and Python 3. The script updates the checkout, validates the configuration, and pulls all selected images **before** stopping the existing stack (including Watchtower). It then starts from the pulled images. A failed pull or validation leaves the running stack untouched. The restart causes downtime but does not remove named volumes. Use `bash deploy/update.sh --check` to validate the current checkout without pulling or restarting, or `COMPOSE_PROFILES=autoupdate bash deploy/update.sh` to restart Watchtower as well.

Required values: root `.env` needs `SKAI_IMAGE_PREFIX`, `SKAI_IMAGE_TAG`, `TRAEFIK_ACME_EMAIL`, and `DOZZLE_TOKEN` (64 lowercase hex characters from `openssl rand -hex 32`); `middleware/.env` needs `OPENROUTER_API_KEY`; `dsh-server/.env` needs `DEEPSEEK_API_KEY` for the deployed agent. Preflight also checks the [voice secret files](#voice). If `DECIDER_URL` points to OpenRouter, preflight requires a decider key in `dsh-server/.env`. The script does not check whether providers accept the keys. `DSH_API_TOKEN` is optional but must match in both service files if set. `SKAI_LIVE_CHAT_PHOTOS` is optional and defaults to `1` (set `0` to hide photo uploads in chat); `SKAI_DEMO_CHAT_ARCHIVE` defaults to `0`. `DSH_BASE_URL` is supplied by Compose. The experimental Dsh console is not configured or routed by this deployment.

If the new revision requires env changes, edit the VPS env files and rerun the updated script. If startup fails after shutdown, fix the reported problem and retry. The script never prints resolved env values or sources the env files as shell code.
