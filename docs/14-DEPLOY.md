# 14 — Деплой: Docker и разворот «одним скриптом» на VPS

Цель: человек с чистым VPS (root/sudo, Docker) разворачивает SKAI **одной командой**,
получает работающий чат с health-проверкой, логами и обновлением. Docker — основной способ,
но есть и «нативный» режим (без Docker) для машин, где контейнеры недоступны.

## 1. Топология

```
                     ┌──────────────────────────── VPS ───────────────────────────┐
  интернет ──443──▶  │ caddy (optional, TLS)  ──▶ gateway :8787                    │
                     │                              ├─ spawn: dsh --profile skai   │
                     │                              └─ HTTP: classifier-text :8765 │
                     │                                      classifier-image :8766│
                     │ volumes: var/, dsh-home, classifier-cache                   │
                     └─────────────────────────────────────────────────────────────┘
```

| Сервис | Образ/база | Порты | Назначение |
|---|---|---|---|
| `gateway` | Node 24 bookworm-slim + DSH pinned + репозиторий | 8787 (наружу через proxy) | HTTP/SSE, стена, DSH runtime (child), домен |
| `classifier-text` | Python 3.12 slim + `jev-style[torch]==0.6.3` | 8765 (только internal) | универсальный классификатор, 0.8B |
| `classifier-image` | тот же образ, `--release 2b --backend torch` | 8766 (только internal) | image-триаж фото (профиль `image`) |
| `caddy` | `caddy:2` | 80/443 | TLS/домен (профиль `tls`) |

Правила:

- наружу публикуется только gateway (и caddy); классификаторы — во внутренней сети
  (`expose`, не `ports`), gateway ходит к ним по именам сервисов;
- DSH runtime **внутри** контейнера gateway: не нужен отдельный сервис, нет сетевого
  протокола наружу; stdout/stdin — только между gateway и dsh-процессом;
- состояние — в named volumes (`var`, `dsh-home`, `classifier-cache`), образы иммутабельны;
- никаких секретов в образах: только env/файл `.env` (0600).

## 2. Файлы в репозитории

```
deploy/
  install.sh            # единая точка входа: docker (по умолчанию) или --native
  update.sh             # пересборка/перезапуск с проверкой health
  status.sh             # контейнеры, health, порты, версия, последние ошибки
  logs.sh               # хвосты логов gateway/classifier/dsh
  smoke.sh              # health + создание сессии + (опц.) тестовое сообщение
  uninstall.sh          # остановка/удаление (с --purge для volumes)
  README.md             # короткая инструкция «как развернуть»
  systemd/              # нативный режим: skai-gateway.service, skai-classifier.service
  .env.example          # переменные деплоя (COMPOSE_PROJECT_NAME, домен, порт)
docker/
  gateway.Dockerfile
  classifier.Dockerfile
  compose.yaml
  Caddyfile.template
docker-compose.yml -> docker/compose.yaml   # удобство `docker compose up`
.dockerignore
```

## 3. `deploy/install.sh` — контракт

```bash
# рекомендуемое: из клона репозитория
./deploy/install.sh

# параметры
./deploy/install.sh \
  --dir /srv/skai \            # куда развернуть (default: /srv/skai)
  --domain chat.example.ru \   # включить caddy+tls
  --port 8787 \                # внешний порт gateway (default: 8787)
  --with-image \               # включить classifier-image (2B, +4.4 ГБ)
  --no-classifier \            # без локального классификатора (heuristic/hosted)
  --deepseek-key sk-... \      # или интерактивно/из env
  --native \                   # без Docker: Node+Python на хосте, systemd
  --install-docker \           # разрешить установку Docker (официальный скрипт)
  --force \                    # перезаписать существующий .env (с бэкапом)
```

Шаги (идемпотентно, `set -euo pipefail`):

1. Проверить ОС/архитектуру/диск (`≥10 ГБ`, с `--with-image` `≥15 ГБ`), RAM (`≥2 ГБ`,
   `--with-image` `≥6 ГБ`), наличие `docker` + `compose v2`; без них — подсказка
   или `--install-docker`.
2. Скопировать/обновить репозиторий в `--dir` (если запущено из клона — rsync/git).
3. Создать `.env` из `.env.example`, сгенерировать `SKAI_INTERNAL_TOKEN`
   (`openssl rand -hex 32`), записать `DEEPSEEK_API_KEY` (не печатать в лог), права `0600`.
4. `docker compose build` (gateway, classifier; image — только с `--with-image`).
5. `docker compose up -d`; ждать health обоих сервисов (`start_period` классификатора
   до 15 мин на первый download весов).
6. `deploy/smoke.sh`: `/api/health`, `POST /api/session`, проверка SSE-заголовков.
7. Вывести URL, команды логов/обновления, напоминание про DNS (если `--domain`).
8. При ошибке — вывести `deploy/logs.sh` и точную причину; ничего не оставлять в полу-состоянии
   (compose down при провале первого старта, кроме `--keep`).

Требования к скрипту: без интерактивных вопросов при заданных флагах; повторный запуск
не ломает существующие данные; секреты не попадают в историю shell (через env/`read -s`);
все действия — с явным логом «OK/FAIL».

**«Сырой» VPS:** минимальный сценарий — `git clone <repo> && cd skai && ./deploy/install.sh`
(или `bash deploy/install.sh --dir /srv/skai`). Docker ставится только по явному
`--install-docker`; без него скрипт завершается с инструкцией.

## 4. Dockerfile: gateway

- `FROM node:24-bookworm-slim`; non-root `skai`; `tini` как init.
- `npm i -g @deepseek-ai/dsh@0.2.2-rc.5` (pinned; артефакт кэшируется слоем);
- копия репозитория (без `var/`, `.git`, `.cache`, `node_modules` — `.dockerignore`);
- entrypoint: `node scripts/doctor.mjs --container` → `node dsh/scripts/setup.mjs` →
  `node dsh/scripts/check.mjs` → `exec node src/http/main.ts`;
- healthcheck: `GET /api/health` (dsh alive, classifier reachable);
- volumes: `/app/var`, `/app/var/dsh-home`; `read_only: true` + `tmpfs: /tmp` — по возможности;
- ресурсы: `mem_limit` (2 ГБ), `pids_limit`, `stop_grace_period: 30s`;
- логи: json-file с ротацией (`max-size 10m`, `max-file 3`).

## 5. Dockerfile: classifier

- `FROM python:3.12-slim`; non-root; `pip install --require-hashes "jev-style[torch]==0.6.3"`;
- `HF_HOME=/cache/huggingface`, `PIP_CACHE_DIR=/cache/pip`, `TMPDIR=/tmp`;
- entrypoint: `jev-style serve --host 0.0.0.0 --port 8765` (text) или `--release 2b
  --backend torch --port 8766` (image); веса скачиваются при первом старте в volume
  `classifier-cache` (или копируются в образ при сборке с `--build-arg BAKE_MODEL=1`);
- healthcheck: `POST /v1/systemone` с коротким вопросом (noul) — проверка реального ответа;
  `start_period: 900s` (первый download); `mem_limit` 3 ГБ (text) / 6 ГБ (image);
- только внутренняя сеть.

## 6. Compose

```yaml
services:
  gateway:
    build: { context: .., dockerfile: docker/gateway.Dockerfile }
    env_file: [../.env]
    ports: ["${SKAI_HTTP_PORT:-8787}:8787"]
    volumes: [skai-var:/app/var]
    healthcheck: { test: ["CMD", "node", "scripts/healthcheck.mjs"], interval: 30s, timeout: 5s, retries: 5 }
    restart: unless-stopped
    networks: [skai]
  classifier-text:
    build: { context: .., dockerfile: docker/classifier.Dockerfile }
    environment: [JEV_STYLE_RELEASE=0.8b]
    expose: ["8765"]
    volumes: [classifier-cache:/cache]
    healthcheck: { test: ["CMD", "python", "-m", "deploy.healthcheck"], start_period: "900s" }
    restart: unless-stopped
    networks: [skai]
  classifier-image:
    profiles: [image]
    build: { context: .., dockerfile: docker/classifier.Dockerfile }
    command: ["jev-style", "serve", "--release", "2b", "--backend", "torch", "--port", "8766"]
    expose: ["8766"]
    volumes: [classifier-cache:/cache]
    networks: [skai]
  caddy:
    profiles: [tls]
    image: caddy:2
    ports: ["80:80", "443:443"]
    volumes: [./Caddyfile:/etc/caddy/Caddyfile:ro, caddy-data:/data]
    networks: [skai]
volumes: { skai-var: {}, classifier-cache: {}, caddy-data: {} }
networks: { skai: { driver: bridge } }
```

Профили: `COMPOSE_PROFILES=image,tls` (или флаги `install.sh`). Сеть `skai` — внутренняя для
classifier (gateway — единственный, кто публикуется).

## 7. Нативный режим (`--native`)

Для VPS без Docker:

1. Проверить Node ≥24, Python ≥3.10, `dsh` (или `DSH_INSTALL_DIR`), место на диске.
2. `node classifier/scripts/setup.mjs [--with-image]` + `serve.mjs` (порт 8765/8766).
3. `node dsh/scripts/setup.mjs && node dsh/scripts/check.mjs`.
4. `node scripts/doctor.mjs`; создать `.env`; напечатать/установить systemd-юниты из
   `deploy/systemd/` (`skai-gateway`, `skai-classifier`); `systemctl enable --now`.
5. Проверить `deploy/smoke.sh`.

Нативный режим — best effort: systemd-юниты и PATH зависят от дистрибутива; скрипт не
редактирует системные файлы без `--native-install-units`.

## 8. Обновление и откат

- `./deploy/update.sh`: `git pull` (или `--ref <tag>`) → `docker compose build` →
  `up -d` → smoke; откат — `--ref <предыдущий тег>`; состояние в volume сохраняется.
- Данные/профиль DSH совместимы; миграции — только аддитивные (см. 06).
- Бэкап: `docker run --rm -v skai-var:/v -v $PWD:/b alpine tar czf /b/skai-var.tgz -C /v .`
  (аудит/состояние); `deploy/backup.sh` (Phase 6).

## 9. Приёмка деплоя

- Свежий Ubuntu 24.04 VPS, Docker установлен: `./deploy/install.sh` → через ≤5 минут
  (без image-модели) `/api/health` = ok, демо-страница открывается, тестовая сессия создаётся.
- `--with-image`: первый старт дольше (download 4.4 ГБ), health после загрузки;
  image-триаж работает (фото наклейки → pass).
- `--no-classifier`: сервис поднимается, классификатор = heuristic (в health `mode=heuristic`).
- Повторный `install.sh` не теряет данные и не дублирует сервисы.
- `update.sh` с тем же тегом — no-op; `uninstall.sh` без `--purge` сохраняет volumes.
- Секреты не видны в `docker inspect` (кроме env), `.env` 0600, лог установки без ключей.

## 10. Риски

| Риск | Мера |
|---|---|
| Docker отсутствует/старый compose | проверка версии; `--install-docker` только явно |
| первый старт classifier долгий | `start_period` 900s, прогресс в логах, `--no-classifier` |
| мало RAM под 2B | проверка RAM, отдельный профиль `image` |
| диск < 10 ГБ | fail до сборки |
| образы тянутся с сети | кэш слоёв; offline-вариант (`BAKE_MODEL=1`, локальный registry) |
| публикация классификатора наружу | `expose`, внутренняя сеть, никаких `ports` |
| утечка ключей в лог | запрет печати, `read -s`, env-file 0600 |
| обновление ломает данные | аддитивные миграции, backup, `--ref` откат |
