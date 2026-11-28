# Work log

- Claimed the frontend packaging task in an isolated worktree; documented the public routes and acceptance criteria before implementation.
- Added the Nginx image, Compose routing, and frontend publishing and promotion with the existing release workflow.
- Built and smoke-tested the image locally; ran client tests and production preflight with synthetic configuration. Requested independent read-only review.
- Addressed the review findings: reused the existing publishing action pins, disabled Nginx access logging for the static server, and added a log privacy regression check. Built and smoke-tested the revised images on both architectures.

## T-001: выравнивание хост-страницы (после ревью владельца)

Прод-образ отдавал заглушку `client/deploy/index.html`, а локальный стенд — реальную
страницу SkyNet из `client/demo/`; команда видела разные страницы. По указанию владельца
страница унифицирована:

- `client/demo/` → `client/site/` (единственный источник: `index.html` + ассеты);
- `client/Dockerfile` копирует `site/` в nginx, `deploy/index.html` удалён;
- `client/.dockerignore` пропускает `site/`;
- `client/deploy/default.conf` отдаёт страницу и ассеты, `/api` → 404, неизвестные пути —
  та же страница;
- Traefik-правило фронтенда в `compose.yml`/`compose.prod.yml` расширено префиксами
  ассетов;
- `client/deploy/smoke.sh` проверяет содержимое страницы, ассеты и `/api/whoami`.
