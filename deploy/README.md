# VPS deployment: GHCR + Watchtower

GitHub Actions tests middleware and publishes both images for Linux `amd64` and `arm64` on pushes to `main` (or manual runs on `main`). Images are named `ghcr.io/<owner>/<repo>-middleware` and `ghcr.io/<owner>/<repo>-dsh`, with the full commit SHA as the build tag. Set the repository Actions variable `SKAI_PROMOTE_DEPLOY=true` to also publish the rolling `deploy` tags **after both images are published**. Leave it unset while Dsh is a mock; only use SHA tags on a staging VPS in the meantime.

## First deploy

On the VPS, install Docker Engine with the current Compose v2 plugin. Run Traefik separately with its Docker provider, an HTTPS entrypoint, an ACME resolver, and an existing shared Docker network. Point the client hostname at Traefik. Copy `compose.yml`, `compose.prod.yml`, and this guide to the VPS. Run the commands below from the directory containing `compose.yml`.

- In the root `.env`, set `SKAI_IMAGE_PREFIX=ghcr.io/<owner>/<repo>` (lowercase), `SKAI_DOMAIN=<client-hostname>`, and, if necessary, `TRAEFIK_NETWORK`, `TRAEFIK_HTTPS_ENTRYPOINT` and `TRAEFIK_CERT_RESOLVER` (defaults: `traefik`, `websecure`, `letsencrypt`). For staging, set `SKAI_IMAGE_TAG=<full commit SHA>`; for auto-updates use `SKAI_IMAGE_TAG=deploy` after promotion is enabled and both tags exist.
- Put `OPENROUTER_API_KEY` and any other app runtime settings in `middleware/.env` on the VPS. Restrict access to both env files. Docker administrators can inspect container environment variables; keep those accounts trusted.
- Create the registry config directory with `install -d -m 0700 deploy/.watchtower-docker`. For private GHCR packages, authenticate as a user with package read access and a classic PAT scoped to `read:packages`: use `docker --config "$PWD/deploy/.watchtower-docker" login ghcr.io -u <github-user> --password-stdin`, providing the PAT on stdin. Use a dedicated config without a host-only credential helper so Watchtower can read it too. For public packages, no login is needed.

```sh
docker --config "$PWD/deploy/.watchtower-docker" compose -f compose.yml -f compose.prod.yml up -d --no-build --pull always
curl --fail --silent --show-error --output /dev/null --write-out '%{http_code}\n' "https://<client-hostname>/api/whoami"
```

The smoke check should print `204`. Dsh is reachable by middleware at `http://dsh:4000`, with outbound internet access and no host port or Traefik route. The middleware session volume survives container replacement.

Once the app runs on the `deploy` tags, enable the optional `autoupdate` profile. Without it, the first-deploy command starts only middleware and Dsh.

If you already started the old standalone `skai-watchtower` Compose project, run `down` with its original Compose file before enabling this profile to avoid running two updaters.

```sh
docker --config "$PWD/deploy/.watchtower-docker" compose -f compose.yml -f compose.prod.yml --profile autoupdate up -d --no-build
docker compose -f compose.yml -f compose.prod.yml --profile autoupdate logs -f watchtower
```

Watchtower polls every five minutes and updates only opted-in Skai containers. Its Docker socket access is effectively host admin access; do not expose the socket or Watchtower to the network. The two tags are promoted separately, and Watchtower updates containers independently, so keep adjacent releases wire-compatible. If promotion fails halfway through, rerun the failed workflow or pin both services to a known-good SHA. Watchtower only updates images; changes to Compose, routing, or VPS settings must be applied manually.

## Rollback and removal

Stop Watchtower with `docker compose -f compose.yml -f compose.prod.yml --profile autoupdate stop watchtower`. Omitting the profile from a later `up` does not stop an already-running Watchtower. Set `SKAI_IMAGE_TAG` in the root `.env` to the previous known-good commit SHA and rerun the app deploy and smoke check. Return to `deploy` and enable the profile again only when ready to resume updates. To remove the stack, run `docker compose -f compose.yml -f compose.prod.yml --profile autoupdate down`; don't use `down -v` unless you intend to delete sessions.
