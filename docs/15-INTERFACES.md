# 15 — Точки соприкосновения (полная карта контрактов)

Каждая точка соприкосновения — это контракт: транспорт, аутентификация, форматы, ошибки,
таймауты, порядок, владелец, тест. Никаких «подразумеваемых» интерфейсов: если две части
общаются, это описано здесь и имеет контрактный тест ([10-TESTING.md](10-TESTING.md)).

## 1. Правила

1. **Один владелец у каждого поля.** Кто создаёт значение — тот его и меняет; остальные читают.
2. **Аддитивная эволюция.** Новые поля — опциональные; ломающее изменение — новая версия
   (`v2`) и переходный период чтения обеих.
3. **Явные ошибки.** Никаких «пустых ответов»: код + сообщение + `retryable`.
4. **Идемпотентность мутаций** по ключу; повтор не создаёт дубль.
5. **Таймаут у каждого хопа**; ретраи только там, где операция безопасна.
6. **Наблюдаемость каждого хопа**: `turnId` как trace-id, длительность, код ошибки; без PII.
7. **Контрактный тест обязателен** для каждой точки (фейк против реального модуля).

## 2. Карта

```mermaid
flowchart LR
  B[Браузер] -->|T01 config| W[Виджет]
  W -->|T02 HTTP/SSE| G[Gateway: L1-L4]
  G -->|T03 systemone| CT[Classifier text]
  G -->|T04 systemone+assets| CI[Classifier image]
  G -->|T05 envelope| D[DSH runtime]
  D -->|T06 internal tools| T[Tool gateway L6]
  T -->|T07 SkynetApi| DOM[Domain L7]
  D -->|T08 tool schemas| M[Модель DeepSeek]
  P[Профиль DSH] -->|T09 persona/skills| D
  G -->|T10 audit/state| S[(var/)]
  CP[Compose/deploy] -->|T11 env/health| G
  CP --> CT
  COL[Координация агентов] -->|T12 файлы/worktree| REPO[Репозиторий]
  V[Voice adapter future] -->|T13 InboundTurn| G
```

| ID | Точка | Транспорт | Владелец | Контракт | Тест |
|---|---|---|---|---|---|
| T01 | `<skai-chat>` → виджет | атрибуты DOM | L0 | [07](07-WIDGET.md) | unit |
| T02 | виджет ↔ gateway | HTTPS + SSE | L1 | [07 §4–5](07-WIDGET.md), §4 ниже | contract + e2e |
| T03 | gateway ↔ classifier text | HTTP systemone | L3 | [02 §2](02-CLASSIFIER.md) | contract |
| T04 | gateway ↔ classifier image | HTTP systemone + assets | L3 | [02 §7](02-CLASSIFIER.md) | contract |
| T05 | L3→L4→L5 | in-process | L4 | [03 §1–2](03-WALL-POLICY.md) | unit |
| T06 | DSH plugin ↔ tool gateway | internal HTTP | L6 | [05 §1](05-TOOLS.md) | contract |
| T07 | tool gateway ↔ domain | in-process интерфейс | L7 | [05 §4](05-TOOLS.md) | unit |
| T08 | DSH agent ↔ model | SDK провайдер | L5 | [04 §7](04-DSH.md) | live |
| T09 | профиль/skills/persona ↔ агент | файлы | DSH | [04 §3–6](04-DSH.md) | profile |
| T10 | gateway ↔ state/audit | файлы | L8 | [01 §6,§9](01-ARCHITECTURE.md) | unit |
| T11 | deploy ↔ сервисы | env/сеть/health | ops | [11](11-OPERATIONS.md), [14](14-DEPLOY.md) | smoke |
| T12 | агенты ↔ репозиторий | файлы/worktree/порты | collab | [13](13-AGENT-COLLAB.md) | collab |
| T13 | voice adapter ↔ ядро | in-process | L0/L2 | [09](09-VOICE.md) | unit |

## 3. Транспорты, аутентификация, ретраи

| Хоп | Аутентификация | Формат | Таймаут | Ретраи | Идемпотентность |
|---|---|---|---|---|---|
| T02 | `sessionId` (непрозрачный), HMAC `actionId`, CORS/CSP | JSON/SSE | 60 s (ход) | нет (ручной повтор) | `turnId` |
| T03 | внутренняя сеть; опционально `Authorization` | JSON (systemone) | 1.5 s | 1 на 429/5xx; breaker 3×/60 s | запрос без сайд-эффектов |
| T04 | то же | JSON + base64 image | 1.5 s | то же | то же |
| T06 | `Bearer SKAI_INTERNAL_TOKEN` | JSON | 15 s | чтение 1; мутации 0 | `sha256(session\|tool\|args)` |
| T07 | in-process | TS интерфейс | 10 s | чтение 1 | ключ заявки |
| T11 | env-file 0600 / compose secrets | env | — | healthcheck | `COMPOSE_PROJECT_NAME` |
| T12 | файловая система (claim) | md/json | — | `doctor` | `O_EXCL` lock |

## 4. Контракты по точкам

### 4.1 T02 — виджет ↔ gateway

```http
POST /api/session              → {sessionId, notice?}
POST /api/chat                 → text/event-stream
POST /api/chat/action          → {accepted: true}
POST /api/attachments          → {attachmentId, ttlSeconds}
POST /api/feedback             → {ok: true}
GET  /api/health               → {status, dsh, classifier, imageClassifier, version}
GET  /api/version              → {version, dshVersion, envelopeVersion}
```

SSE-события (порядок гарантирован, соединение закрывается после `done|error`):
`notice`, `status`, `assistant`, `activity`, `actions`, `done`, `error`.
Ошибки — коды из §5; `retryable` указывает, предлагать ли «Повторить».

### 4.2 T03/T04 — gateway ↔ классификатор

Запрос/ответ — ровно контракт SystemOne (см. [02](02-CLASSIFIER.md)); gateway добавляет:
`classifier` (источник), `latencyMs`, `degraded`, `imageDecision`. Ответ классификатора не
содержит пользовательского текста — только вероятности.

### 4.3 T05 — envelope (L4 → L5)

Схема `envelope.v1` ([03 §2](03-WALL-POLICY.md#2-envelope)); поле `v` обязательно; неизвестные
поля агент игнорирует; gateway отклоняет ход, если envelope не валиден по схеме.

### 4.4 T06 — DSH plugin ↔ tool gateway

```http
POST /internal/policy/check  {sessionId, tool, args} → {allow, reason?}
POST /internal/tools/:name   {sessionId, args, consent?} → {ok, data?, ui?, error?}
```

Оба требуют `Bearer SKAI_INTERNAL_TOKEN`; `sessionId` обязан совпадать с активной сессией;
`policy/check` — быстрый (≤50 мс) и без сайд-эффектов; `tools/*` — единственный путь к домену.

### 4.5 T08 — агент ↔ модель

Провайдер/модель/лимиты задаются `initialize`; ошибки провайдера маппятся в `AGENT_*`;
tool-схемы (названия/описания/параметры) — модель-видимый контракт, меняются только с
обновлением документации и фикстурами.

### 4.6 T09 — профиль ↔ агент

| Файл | Кто читает | Контракт |
|---|---|---|
| `dsh/persona.md` | `system-prompt` | правила поведения; без фактов о тарифах |
| `content/skills/*/SKILL.md` | `skill`/`tool-skill` | frontmatter `name/description/whenToUse`; тело ≤32 КБ |
| `content/data/*.json` | инструменты L6/L7 | схемы и инварианты [06](06-CONTENT-DATA.md) |
| `dsh/profile/cordis.patch.yml` | DSH loader | ряды/конфиги [04 §3](04-DSH.md) |

### 4.7 T11 — deploy ↔ сервисы

Переменные, health-контракты, volumes, профили `image`/`tls` — [14](14-DEPLOY.md).
`/api/health` — единственный контракт готовности; `smoke.sh` использует только его и публичные
эндпоинты.

### 4.8 T12 — агенты ↔ репозиторий

Карточка задачи, папка задачи и worktree — [13](13-AGENT-COLLAB.md). Контракт: вне `scope`
не пишем; claim/lock/port-реестр; перед внешним ревью — сабагент-ревью ([13 §5.3](13-AGENT-COLLAB.md)).

### 4.9 T13 — голосовой шов

`Channel`, `InboundTurn`, `OutboundTurn`, `TranscriptionProvider` — [09 §2](09-VOICE.md).
Ядро не зависит от DOM/SSE; голосовой адаптер не получает image-блоки.

## 5. Единый реестр кодов ошибок

| Код | Слой | HTTP/SSE | Копия | Retryable |
|---|---|---|---|---|
| `BAD_INPUT` | L1 | 400 | `error_bad_input` | нет |
| `RATE_LIMITED` | L1 | 429 | `error_rate_limited` | да (позже) |
| `SESSION_UNKNOWN` | L1 | 404 | `error_session` | нет |
| `ATTACHMENT_TOO_BIG` / `ATTACHMENT_TYPE` | L1 | 413/415 | `error_attachment` | нет |
| `ADDRESS_CITY` / `ADDRESS_STREET_UNKNOWN` / `ADDRESS_HOUSE_UNKNOWN` / `ADDRESS_APT_INVALID` | L7 | tool | `copy.address_*` | да (исправить ввод) |
| `CLASSIFIER_UNAVAILABLE` / `CLASSIFIER_BAD_RESPONSE` | L3 |—| `error_classifier` | да |
| `AGENT_UNAVAILABLE` | L5 | 503 | `error_agent_unavailable` | да |
| `AGENT_TIMEOUT` | L5 | SSE | `error_agent_timeout` | да |
| `PROVIDER_ERROR` | L5 | SSE | `error_provider` | да |
| `CONSENT_INVALID` / `CONSENT_USED` / `CONSENT_EXPIRED` | L4/L6 | tool | `copy.consent_*` | нет |
| `TOOL_DENIED` / `TOOL_ARGS_INVALID` / `BUDGET_EXCEEDED` | L6 | tool | `copy.tool_*` | нет |
| `TOOL_FAILED` / `DOMAIN_ERROR` / `NOT_FOUND` | L6/L7 | tool | `copy.tool_failed` | зависит |
| `IDEMPOTENT_REPLAY` | L6 | tool | — | нет (успех) |
| `STT_LOW_CONFIDENCE` (future) | L0 | voice | `error_stt` | да |
| `INTERNAL` | любой | 500 | `error_internal` | да |

Правила: коды стабильны, не переименовываются; пользовательский текст — только из
`content/copy.json`; внутренние детали — в лог, не в SSE.

## 6. Порядок, согласованность, владение

- Внутри сессии ходы **сериализованы** (очередь ≤2); один ход — один `turnId`.
- SSE-порядок фиксирован: `notice* → status → assistant* → activity* → actions? → done|error`;
  `notice` всегда до первого `assistant`.
- Инструменты в ходе — последовательные (кроме разрешённых параллельных чтений);
  `tool/call` всегда раньше соответствующего `tool/result`.
- Аудит — append-only; порядок записей совпадает с порядком событий.
- Владение полями: `sessionId` (L1), `turnId` (L1), `verdict` (L3), `decision/envelope/
  consent/notice/experiment` (L4), `tool calls/results` (L6), `addressRef/application/ticket`
  (L7), `audit` (L8). Поле меняет только владелец.

## 7. Версионирование

| Контракт | Версия | Правило совместимости |
|---|---|---|
| `envelope` | `v:1` | новые поля — опциональные; ломающее → `v:2`, gateway читает 1 и 2 |
| SSE | `v1` (имена событий) | новые события допустимы; старые не меняют смысл |
| internal tools | `v1` | новый инструмент — аддитивно; аргументы не переименовываются |
| `systemone` | внешний | версия модели в `manifest.json`; ответы логируются с `model` |
| `SkynetApi` | `v1` | новые операции — аддитивно; поля ответов не удаляются |
| `content/*.json` | `version` в файле | миграции аддитивные, проверяются инвариантами |
| профиль DSH | `dsh/VERSION` | `check.mjs` валидирует ряды после апгрейда |

## 8. Наблюдаемость по хопам

`turnId` — trace-id: `var/audit/turns.jsonl` содержит `latency` по хопам
(`classify`, `classifyImage`, `agent`, `tools[]`), `classifier` источник, `decision`,
`error.code`. Логи — без PII; метрики — счётчики/латентности по каждому хопу.
`/api/health` агрегирует состояние T03/T04/T06/T08.

## 9. Тесты контрактов (минимальный набор)

| ID | Контрактный тест |
|---|---|
| T02 | SSE-порядок, коды ошибок, `actionId` HMAC, размеры |
| T03/T04 | форма запроса/ответа, деградации, image-решения |
| T05 | схема envelope, PII-отсутствие, лимиты |
| T06 | auth, allow-list, consent, бюджет, идемпотентность |
| T07 | availability/router/address/notice/сигналы |
| T11 | `/api/health`, `smoke.sh` |
| T12 | claim/worktree/ports/ревью-гейт |
| T13 | NullTranscriber, отсутствие DOM-зависимостей |

## 10. Новая точка соприкосновения: чек-лист

Добавляя интеграцию, опишите: направление, транспорт, auth, версию, payload (пример),
ошибки (коды), таймаут/ретраи, идемпотентность, порядок, владельца поля, метрики, тест.
Без этого PR не принимается; при ломающем изменении — новый ADR.
