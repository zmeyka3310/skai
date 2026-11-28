# Skai middleware

Requires Node.js 22.12+ for the build toolchain and Bun 1.4.4+ for the production server. Run these commands from this directory:

```sh
npm ci
npm run build
cp .env.example .env
# Edit .env and set DSH_BASE_URL and OPENROUTER_API_KEY.
bun .output/server/index.mjs
```

Bun loads `.env` automatically from the working directory; no dotenv package or `--env-file` is needed. For a local production profile, start with `NODE_ENV=production` to also load `.env.production`. The container sets `NODE_ENV=production` and receives its environment from Compose; no environment files are baked into the image.

`npm run dev` starts Nitro's development server. `npm run typecheck` checks the TypeScript types; `npm test` builds the server and tests the Bun runtime and automatic `.env` loading against local mock Dsh and OpenRouter servers. No external services or API keys are needed after installing dependencies. Production uses Nitro's Node-compatible adapter on Bun to preserve streaming request reads and enforce the Protobuf body limit without buffering the full request first.

## Debug logs

Debug logs go to stdout as JSON lines and are **on by default**, including in production. Each middleware request has a generated `requestId` shared by its session, classifier, Dsh and HTTP status events. `decision.finish` logs the category returned by the decider; `message.classified` logs the final category after middleware overrides. Logs include upstream timings but omit chat text, media, tokens, user IDs, URLs and raw upstream errors. Set `MIDDLEWARE_DEBUG=false` in the environment to turn off middleware debug logs without silencing Nitro's own logs.

## Production container

Build from the **repository root** so the build can generate codecs from [entities.proto](../entities.proto):

```sh
docker build -f middleware/Dockerfile -t skai-middleware .
```

The image listens on `0.0.0.0:3000` by default (`NITRO_HOST` and `NITRO_PORT`). Compose supplies `DSH_BASE_URL`, `OPENROUTER_API_KEY`, and any optional runtime settings. Traefik terminates TLS and strips `/api`; Nitro still serves `/whoami`, `/history`, and `/sendMessage` directly.

The image runs Bun as `bun` (UID/GID `1000:1000`). For persistence, mount storage at `/var/lib/skai/sessions` or set `MIDDLEWARE_SESSION_DIR` to a different writable directory. A mount hides the directory prepared in the image, so ensure the mounted directory and any existing session files are writable by container UID/GID `1000:1000` (after any user-namespace mapping), and that parent directories are traversable. Owner-only permissions (`0700` for the directory) are recommended.

To smoke-test without Dsh or OpenRouter, start an isolated container, then check its UID and probe `/whoami` from inside it:

```sh
docker run -d --rm --network none --name skai-middleware-smoke skai-middleware
docker exec skai-middleware-smoke bun -e '
  const assert = require("node:assert/strict");
  (async () => {
    assert.equal(process.getuid(), 1000);
    let response;
    for (let attempt = 0; attempt < 30 && !response; attempt++) {
      response = await fetch("http://127.0.0.1:3000/whoami").catch(() => undefined);
      if (!response) await Bun.sleep(100);
    }
    assert.ok(response, "Nitro did not start");
    assert.equal(response.status, 204);
    assert.match(response.headers.get("set-cookie"), /^token=/);
    assert.equal(await response.text(), "");
    console.log("Non-root Nitro: GET /whoami returned 204 and Set-Cookie");
  })().catch(error => { console.error(error); process.exitCode = 1; });'
docker stop skai-middleware-smoke
```

## HTTP contract

| Client request | Result |
| --- | --- |
| `GET /whoami` | Returns `204 No Content` with a `Set-Cookie: token=…` header. Reuses a valid session or issues a new one. |
| `GET /history` | Requires the `token` cookie. Relays binary `DshHistory` from `GET /history?uid=<decimal uint64>`. Client can decode it as `IngressHistory`; the extra UID field is ignored. |
| `POST /sendMessage` | Requires the cookie and a binary `IngressMessage` (`client: true`; optional media is raw bytes). The middleware sends binary `DshMessage` to Dsh, waits for its reply, then relays the reply bytes unchanged. The send reply type is not declared in the proto. |

Both HTTP hops use `application/x-protobuf` for bodies and also accept `application/protobuf`. The build derives the binary codecs from [entities.proto](../entities.proto). Errors carry an HTTP status with no body. HTTP redirects from Dsh are treated as upstream errors, and Dsh's cookies are not forwarded.

Dsh history is ordered oldest-first. The classifier receives only the text and speaker of up to two previous messages plus the current one. Off-topic messages return `422`; missing or invalid session cookies return `401`. If history or classification fails, nothing is sent to Dsh's `POST /sendMessage`. A Dsh send timeout returns `504`, but does not guarantee that Dsh stopped processing; the middleware never automatically retries it.

Mount the middleware on the Client's origin. The `token` cookie is `HttpOnly`, `SameSite=Strict` and `Secure` by default; set `MIDDLEWARE_COOKIE_SECURE=false` only for local HTTP development. Keep Dsh private or authenticate the middleware using `DSH_API_TOKEN`. Use persistent storage for `MIDDLEWARE_SESSION_DIR` if tokens must survive redeploys. Tokens represent anonymous sessions; apply rate limits at the ingress before public deployment.

The classifier uses the [OpenRouter Decisions API](https://openrouter.ai/docs/guides/features/decisions) and defaults to `perplexity/pplx-decider-flash-v1.3:free`. `OPENROUTER_DECISIONS_URL` can point to a trusted compatible endpoint for testing. The resulting on-wire assumptions are documented in [AGENTS.md](AGENTS.md).
## Local admin console

From `middleware/`, run `npm ci` if dependencies aren’t installed yet. Put the VPS’s `DOZZLE_TOKEN` in `admin/.env` (git-ignored), then run:

```sh
node admin/server.mjs
```

Open `http://127.0.0.1:3030`. If the port is busy, set `ADMIN_PORT` to another port. The console uses the live API at `https://skai.hudalla.dev`: start a session with **Who am I**, then fetch history or send a text message. It displays a chat transcript, status and latency, and an illustrative request path. Expand **Raw request and response** to inspect the decoded Protobuf. Actions affect the live service, so use synthetic messages. **Reset session** clears the cookie held by the local server; it doesn’t delete upstream history.

The Dozzle panel loads and streams logs through the local server, which reads `admin/.env` at startup and attaches the token only to the live `/dozzle/` path. Restart the server after changing the token. Without a token, the API tester still works. This tool is not part of the production image. It shows the public API request and response and the available service logs, not a separate capture of middleware-to-Dsh traffic.
### Подтверждение заявки в следующем ходе

На каждый валидный `POST /sendMessage` middleware создаёт случайный ID хода до классификации.
При отправке в DSH добавляет `X-Skai-Turn` и (если известен) `X-Skai-Previous-Turn` из своей
сессии; значения из запроса браузера не используются. DSH сверяет предыдущий ход с предложением
записи. Поэтому после отклонённой классификатором реплики одно «да» не подтвердит старый визит.
После рестарта middleware или утраты этой привязки детали нужно согласовать снова.
