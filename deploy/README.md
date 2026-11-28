# VPS deployment: GHCR + Watchtower

On pushes to `main` (or manual runs on `main`), GitHub Actions tests middleware first, then builds and publishes both images in parallel for Linux `amd64` and `arm64`. Images are named `ghcr.io/<owner>/<repo>-middleware` and `ghcr.io/<owner>/<repo>-dsh`, with the full commit SHA as the build tag. A separate job tags both images as `latest` only after both publishes succeed. Set the repository Actions variable `SKAI_PROMOTE_DEPLOY=true` to also update the rolling `deploy` tags used by Watchtower. Validate the real Dsh runtime on staging before enabling promotion.

## First deploy

On the VPS, install Docker Engine with the current Compose v2 plugin. Point the `skai.hudalla.dev` A record at the VPS (and its AAAA record only if IPv6 works). Allow inbound TCP 80 and 443 and make sure no other proxy is using them. Production Compose starts Traefik and creates its ingress network; no separate proxy or network setup is needed. Traefik redirects HTTP to HTTPS and obtains and renews the Let's Encrypt certificate using HTTP-01 on port 80. Copy `compose.yml`, `compose.prod.yml`, and this guide to the VPS. Run the commands below from the directory containing `compose.yml`.

- In the root `.env`, set `SKAI_IMAGE_PREFIX=ghcr.io/<owner>/<repo>` (lowercase) and `TRAEFIK_ACME_EMAIL` to your Let's Encrypt contact email. The production domain defaults to `skai.hudalla.dev`; set `SKAI_DOMAIN` only to use a different DNS name. For staging, set `SKAI_IMAGE_TAG=<full commit SHA>`; for auto-updates use `SKAI_IMAGE_TAG=deploy` after promotion is enabled and both tags exist.
- Put `OPENROUTER_API_KEY` and any other app runtime settings in `middleware/.env` on the VPS. Restrict access to both env files. Docker administrators can inspect container environment variables; keep those accounts trusted.
- For Dsh agent turns, set `DEEPSEEK_API_KEY` in `dsh-server/.env`. For the default DeepSeek endpoint, use a DeepSeek key. To run the agent through OpenRouter, set `DSH_INFERENCE_BASE_URL=https://openrouter.ai/api` and use an OpenRouter key in `DEEPSEEK_API_KEY`. This setting does not change either classifier.
- For Dsh’s internal decider, set `DECIDER_URL` to a reachable private decider or `https://openrouter.ai/api/alpha/decisions`. The OpenRouter endpoint also requires `DECIDER_API_KEY` (or `OPENROUTER_API_KEY`) **in `dsh-server/.env`**. The Python decider and model weights are not bundled. Without a reachable decider, Dsh falls back to the agent. See [Dsh configuration](../dsh-server/README.md) for optional model, timeout, and health-check overrides.
- If setting `DSH_API_TOKEN`, use the same value in both service env files. Keep `dsh-server/.env` private too.
- Create the registry config directory with `install -d -m 0700 deploy/.watchtower-docker`. For private GHCR packages, authenticate as a user with package read access and a classic PAT scoped to `read:packages`: use `docker --config "$PWD/deploy/.watchtower-docker" login ghcr.io -u <github-user> --password-stdin`, providing the PAT on stdin. Use a dedicated config without a host-only credential helper so Watchtower can read it too. For public packages, no login is needed.

```sh
docker --config "$PWD/deploy/.watchtower-docker" compose -f compose.yml -f compose.prod.yml up -d --no-build --pull always
curl --fail --silent --show-error --output /dev/null --write-out '%{http_code}\n' https://skai.hudalla.dev/api/whoami
```

The smoke check should print `204`. If the certificate isn't ready yet, check `docker compose -f compose.yml -f compose.prod.yml logs traefik` and retry. The app API is routed under `/api`; this stack does not serve a frontend at `/`. Dsh is reachable by middleware at `http://dsh:8099`, with outbound internet access and no host port or Traefik route. Named volumes preserve middleware sessions and the ACME account and certificates across container replacement.

### Log viewer

Before running production Compose, generate a random token with `openssl rand -hex 32` and set `DOZZLE_TOKEN` in the root `.env`. Dozzle is available at `https://skai.hudalla.dev/dozzle/` only when the request includes `X-Dozzle-Token` with that exact value. Requests with a missing or incorrect token get `404`. To use the UI, configure your browser or a local proxy to add the header to **every** request under `/dozzle/`, including assets and live log streams. Do not put the token in a URL or send it to other paths.

Dozzle has no published port and only joins a private network shared with Traefik. Its UI is filtered to the Skai Compose project, and container actions and shell access are disabled. The token is visible to Docker administrators through the Traefik routing label; avoid sharing rendered Compose output. A read-only Docker socket mount does not restrict which API calls the socket accepts, so keep the container and Docker host trusted. To rotate the token, edit `.env` and reapply production Compose.

Once the app runs on the `deploy` tags, enable the optional `autoupdate` profile. Without it, the first-deploy command starts Traefik, middleware, Dsh and Dozzle, but not Watchtower.

If you already started the old standalone `skai-watchtower` Compose project, run `down` with its original Compose file before enabling this profile to avoid running two updaters.

```sh
docker --config "$PWD/deploy/.watchtower-docker" compose -f compose.yml -f compose.prod.yml --profile autoupdate up -d --no-build
docker compose -f compose.yml -f compose.prod.yml --profile autoupdate logs -f watchtower
```

Watchtower polls every five minutes and updates only opted-in Skai containers. Its Docker socket access is effectively host admin access; do not expose the socket or Watchtower to the network. The two tags are promoted separately, and Watchtower updates containers independently, so keep adjacent releases wire-compatible. If promotion fails halfway through, retry only if no newer release has been published; rerunning an older workflow can move the rolling tags back. Alternatively, pin both services to a known-good SHA. Watchtower only updates images; changes to Compose, routing, or VPS settings must be applied manually.

## Rollback and removal

Stop Watchtower with `docker compose -f compose.yml -f compose.prod.yml --profile autoupdate stop watchtower`. Omitting the profile from a later `up` does not stop an already-running Watchtower. Set `SKAI_IMAGE_TAG` in the root `.env` to the previous known-good commit SHA and rerun the app deploy and smoke check. Return to `deploy` and enable the profile again only when ready to resume updates. To remove the stack, run `docker compose -f compose.yml -f compose.prod.yml --profile autoupdate down`; don't use `down -v` unless you intend to delete sessions and ACME state.

## Update the VPS checkout

Run `bash deploy/update.sh` from a clean Git checkout on the VPS with an upstream branch, Docker Compose v2, and Python 3. The script runs `git pull --rebase` first, validates the updated Compose settings and env files, then stops the production stack (including any existing Watchtower) and starts it with the published images. A failed pull or validation leaves the running stack untouched. The restart causes downtime but does not remove named volumes. Use `bash deploy/update.sh --check` to validate the current checkout without pulling or restarting, or `COMPOSE_PROFILES=autoupdate bash deploy/update.sh` to restart Watchtower as well.

Required values: root `.env` needs `SKAI_IMAGE_PREFIX`, `SKAI_IMAGE_TAG`, `TRAEFIK_ACME_EMAIL`, and `DOZZLE_TOKEN` (64 lowercase hex characters from `openssl rand -hex 32`); `middleware/.env` needs `OPENROUTER_API_KEY`; `dsh-server/.env` needs `DEEPSEEK_API_KEY` for the deployed agent. If `DECIDER_URL` points to OpenRouter, preflight also requires a decider key in `dsh-server/.env`. The script checks presence, not whether providers accept the keys. `DSH_API_TOKEN` is optional but must match in both service files if set. `DSH_BASE_URL` is supplied by Compose. The experimental Dsh console is not configured or routed by this deployment.

If the new revision requires env changes, edit the VPS env files and rerun the updated script. If startup fails after shutdown, fix the reported problem and retry. The script never prints resolved env values or sources the env files as shell code.
