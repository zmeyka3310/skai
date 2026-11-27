# 11 — Эксплуатация

## 1. Требования

| Компонент | Требование |
|---|---|
| Node.js | ≥ 24 (type stripping, без сборки) |
| DSH | `0.2.2-rc.5` (`dsh` в PATH или `DSH_INSTALL_DIR`) |
| DeepSeek | `DEEPSEEK_API_KEY` для live-агента; модель по умолчанию `deepseek-flash` |
| Python (опц.) | ≥ 3.10 для локального классификатора; venv в `var/classifier/venv` |
| Диск | ~2 ГБ (text 0.8B); до ~6 ГБ с image-моделью 2B torch; + место под `var/` |
| Сеть | PyPI/HF для установки модели; `api.deepseek.com` для агента; `api.typesafe.ai` только в `hosted` |
| ОС | Linux x86_64 (демо), macOS для локальной разработки (MLX) |
| Права | запись только в репозиторий (`var/`, `.cache/`, `classifier/.venv`); `~/.dsh`/`~/.npm` не трогаем |

## 2. Переменные окружения

| Переменная | Дефолт | Смысл |
|---|---|---|
| `SKAI_PORT` | `8787` | HTTP-порт gateway |
| `SKAI_SITE_BASE_URL` | `https://skynet.example` | база deeplink'ов |
| `SKAI_ALLOWED_ORIGINS` | пусто | CORS allowlist (через запятую) |
| `SKAI_RATE_LIMIT_PER_MIN` | `20` | сообщений на IP в минуту |
| `SKAI_ROOT` | путь репозитория | корень (для патчей/данных) |
| `SKAI_DSH_BIN` | `dsh` | запуск runtime (`node <install>/lib/bin.js` при `DSH_INSTALL_DIR`) |
| `SKAI_DSH_HOME` | `var/dsh-home` | DSH home (профиль, сессии) |
| `SKAI_DSH_PROFILE` | `skai` | имя профиля |
| `DEEPSEEK_API_KEY` | — | ключ агента |
| `SKAI_AGENT_PROVIDER` | `deepseek-official` | провайдер |
| `SKAI_AGENT_MODEL` | `deepseek-flash` | модель |
| `SKAI_AGENT_EFFORT` | пусто | reasoning effort (если поддерживается) |
| `SKAI_AGENT_IMAGE` | `true` | передавать фото (после image-триажа) в модель |
| `SKAI_TURN_TIMEOUT_MS` | `60000` | таймаут хода |
| `SKAI_CLASSIFIER_MODE` | `auto` | `auto|local|hosted|heuristic|fake` |
| `SKAI_CLASSIFIER_URL` | `http://127.0.0.1:8765` | text-классификатор |
| `SKAI_CLASSIFIER_RELEASE` | `0.8b` | release text-модели |
| `SKAI_CLASSIFIER_IMAGE` | `auto` | `auto|on|off` — image-триаж |
| `SKAI_CLASSIFIER_IMAGE_URL` | `http://127.0.0.1:8766` | image-модель (2B torch) |
| `SKAI_IMAGE_TRIAGE` | `strict` | судьба `ask`-ветки: `strict|loose` |
| `SKAI_IMAGE_MAX_ATTEMPTS` | `2` | повторы фото |
| `SKAI_ALLOW_HOSTED_IMAGES` | `false` | отправлять фото в hosted Jev (не рекомендуется) |
| `TYPESAFE_API_KEY` | — | hosted Jev |
| `SKAI_JEV_MODEL` | `jev-1.13.0` | модель hosted |
| `SKAI_ADJUDICATOR` | `off` | `off|deepseek` |
| `SKAI_CITY` | `Санкт-Петербург` | фиксированный город |
| `SKAI_TZ` | `Europe/Moscow` | часовой пояс для ETA/логов |
| `SKAI_COMPLAINT_TAU_HOURS` | `6` | τ затухания счётчика жалоб |
| `SKAI_COMPLAINT_THRESHOLD` | `3` | порог suspected |
| `SKAI_INTERNAL_TOKEN` | генерируется | токен `/internal/*` (файл `var/config/internal-token`) |
| `SKAI_ATTACHMENT_MAX_MB` | `5` | размер фото |
| `SKAI_ATTACHMENT_TTL_HOURS` | `24` | TTL фото |
| `SKAI_EXPERIMENTS` | `on` | A/B |
| `SKAI_COLLAB_DIR` | `collab` | папка координации агентов |
| `SKAI_COLLAB_CLAIM_TTL_MIN` | `30` | TTL claim (см. docs/13) |

Полный пример — [`.env.example`](../.env.example).

## 3. Установка и запуск

```bash
# 1. проверка окружения
node scripts/doctor.mjs

# 2. DSH-профиль
node dsh/scripts/setup.mjs
node dsh/scripts/check.mjs

# 3. классификатор (опционально, но рекомендуется)
node classifier/scripts/setup.mjs            # text 0.8B
node classifier/scripts/setup.mjs --with-image  # + 2B torch для image-триажа
node classifier/scripts/serve.mjs

# 4. gateway (+ демо-страница)
node scripts/dev.mjs            # gateway + проверка окружения; http://127.0.0.1:8787
# прод:
node src/http/main.ts
```

Порты: gateway `8787`, text-классификатор `8765`, image-классификатор `8766`, DSH — stdio.

## 4. Каталоги состояния

| Путь | Что | Бэкап |
|---|---|---|
| `var/dsh-home/` | профиль skai, sessions JSONL DSH | да (сессии), профиль восстанавливается `setup.mjs` |
| `var/state/sessions/` | состояние чатов (без сырого текста) | да |
| `var/state/applications.json`, `tickets.json`, `address_signals.json` | заявки/тикеты/счётчики | да |
| `var/audit/turns.jsonl`, `experiments.jsonl` | аудит и метрики | да (ротация 30 дней) |
| `var/attachments/` | фото | нет (TTL 24 ч) |
| `var/config/internal-token` | токен | нет (перегенерируется) |
| `var/classifier/` | venv, manifest, PID | нет |
| `classifier/.venv/`, `.cache/` | окружение модели | нет |
| `collab/`, `var/collab/` | координация агентов | `collab/` — в git |

## 5. Логи и аудит

- `var/log/gateway.log` — HTTP, ошибки, старт/стоп (JSON lines).
- `var/log/dsh.log` — stderr runtime (JSON-RPC в stdout не логируется).
- `var/log/classifier.log` — stdout/stderr jev-style.
- `var/audit/turns.jsonl` — один ход: см. [01-ARCHITECTURE.md §9](01-ARCHITECTURE.md#9-наблюдаемость).
- `var/audit/experiments.jsonl` — события A/B.
- **Правило:** нигде нет сырого пользовательского текста, телефонов, email, ФИО и адреса
  с квартирой; только хэши/идентификаторы.

Ротация: аудит — 30 дней, логи — 14 дней; файлы не растут бесконечно (daily rotation,
Phase 6).

## 6. Секреты

- `DEEPSEEK_API_KEY`, `TYPESAFE_API_KEY` — только env, не в git.
- `SKAI_INTERNAL_TOKEN` — генерируется при первом старте, файл `0600`, в git не попадает.
- Consent-токены — HMAC-подпись, живут 15 минут, в логах не печатаются.
- Фото не логируются; серийники/адрес не сохраняются.
- Pre-commit проверка секретов (Phase 2).

## 7. Runbook

### 7.1 Gateway не стартует

1. `node scripts/doctor.mjs` — Node/DSH/диск/данные.
2. JSON-данные валидны? Gateway падает fail-loud с путём и полем.
3. Порт занят: `ss -ltnp | grep 8787`.
4. Нет профиля: `node dsh/scripts/setup.mjs && node dsh/scripts/check.mjs`.

### 7.2 Агент отвечает `503 agent_unavailable`

- `DEEPSEEK_API_KEY` задан? Модель существует в каталоге провайдера?
- `dsh/scripts/check.mjs` проходит?
- `var/log/dsh.log` — ошибка initialize/модели/квоты.
- Временно: работать с фейковым runtime (тесты) или включить эскалацию на оператора.

### 7.3 Классификатор недоступен

- `node classifier/scripts/status.mjs`; порт `8765`/`8766`; лог.
- `auto` сам уйдёт в hosted/heuristic (смотрите `classifier` в аудите).
- Худший случай: `SKAI_CLASSIFIER_MODE=heuristic` (качество ниже, но сервис жив).

### 7.4 Image-триаж не работает

- `SKAI_CLASSIFIER_IMAGE`: `on` без модели — fail-loud; `auto` — деградация в `unavailable`.
- 2B torch: проверьте диск/память (`free -h`), release/backend в manifest.
- Временно: `SKAI_CLASSIFIER_IMAGE=off` + `SKAI_AGENT_IMAGE=false` (интервью текстом).

### 7.5 Установка `jev-style`/torch упала

- Python ≥3.10; для 3.14 — свежий torch (cp314); сообщение setup содержит причину.
- Альтернатива: `SKAI_CLASSIFIER_MODE=hosted` (`TYPESAFE_API_KEY`) или `heuristic`.
- Офлайн: `--offline --model-dir <путь>`.

### 7.6 Ходы таймаутят

- `SKAI_TURN_TIMEOUT_MS`; латентность классификатора/модели; image-модель на CPU медленная.
- Два таймаута подряд у сессии → gateway перезапустит runtime (все сессии resume).
- Проверьте `var/log/dsh.log` и лимиты провайдера.

### 7.7 Подозрение на инъекцию/утечку

- `var/audit/turns.jsonl`: `decision=refuse`, `reason`, `inputSha256`.
- Инъекция прошла? Добавить паттерн/пример в фикстуры, поднять порог, закрыть в skill/persona.
- Промпт/системные данные не раскрываются: проверить `copy.refuse_injection`.

### 7.8 Счётчик жалоб «зашкалил»

- `var/state/address_signals.json`; порог/τ; сброс после закрытия официальной аварии.
- Ложные срабатывания: проверить дедуп (1/сессия/60 мин), снизить порог или τ.

### 7.9 A/B показывает странности

- `SKAI_EXPERIMENTS=off` (kill switch);
- `GET /api/dev/experiments`; проверить sticky/override в state;
- вариант не должен менять safety/consent (guardrails).

## 8. Мониторинг (минимум)

`GET /api/health` → `{status, uptime, dsh:{alive,lastInitAt}, classifier:{mode,alive,lastLatencyMs},
imageClassifier:{alive}, version}`; `GET /api/version`.
Метрики для внешнего сбора (Phase 6): счётчики решений/источников/ошибок, p50/p95 latency,
очередь ходов, размер `var/`, число сессий.

## 9. Обновление

- DSH: см. [04-DSH.md §11](04-DSH.md#11-обновление-dsh).
- Данные/пороги/эксперименты: правка JSON → прогон инвариантов/e2e → коммит.
- Модель классификатора: новый release → `setup.mjs` → `test/contract` → сравнить метрики.
- Gateway: `node --test test/` перед выкладкой; health после.

## 10. Ретенция и приватность

- Фото 24 ч; аудит 30 дней; сессии чата 24 ч (inactive TTL); DSH JSONL — по политике
  компании (демо: 30 дней).
- PII в vault — только память процесса; после рестарта значения теряются — контакт
  запрашивается заново (это осознанное ограничение демо).
- Hosted-сервисы: классификатор (текст) и модель (текст+фото при `pass`) — уходят наружу;
  для приватного контура: local classifier + self-hosted модель (вне scope демо).
