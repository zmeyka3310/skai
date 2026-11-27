# 01 — Архитектура

## 1. Восемь слоёв

```
L0 Каналы        web-виджет и демо-страница (текст + фото)   (future: phone → STT → L1)
L1 Edge          auth сессии, rate-limit, размер, CORS, idempotency, sanitize, attachments
L2 Normalize     канонический текст, язык, PII-редакция (placeholder ↔ vault)
L3 Classify      каскад: rules → local jev-style → hosted Jev → adjudicator LLM → heuristic;
                 image-триаж (drop/retake/pass/ask) для фото наклейки роутера
L4 Policy        решение, пороги, consent, actions, notice, complaint score, A/B-вариант
L5 Agent         DSH SDK client, сессии, envelope, image-блоки, стрим, resume
L6 Tool Gateway  PEP: allow-list по вердикту, consent, идемпотентность, лимиты
L7 Domain        SkyNet mock: дома/технологии, тарифы, роутеры, статусы/ETA, заявки, CRM
L8 Observability audit JSONL, experiment-события, метрики, latency, dev-trace
```

Правила слоёв:

1. **Снизу вверх не течёт.** L7 не знает про DSH, L5/L6 не знают про браузер, L0/L2 не знают
   про DSH. Это обеспечивает шов для телефонии ([09-VOICE.md](09-VOICE.md)).
2. **Классификатор не решает, что отвечать.** L3 отдаёт вероятности, L4 — детерминированный
   код с порогами из данных.
3. **Модель не рисует UI.** Кнопки, ссылки, карточки и consent собираются из данных L4/L6/L7.
4. **Агент не ходит в интернет/сайт напрямую.** Только инструменты L6 по internal HTTP.
5. **Всё, что видит пользователь, детерминировано либо промаркировано** (`notice` — данные,
   `assistant` — модель, `activity` — факт вызова инструмента).
6. **Изображения проходят триаж до агента.** `drop`/`retake` решаются стеной без DSH;
   `pass` отправляет фото image-блоком; `unavailable` — интервью текстом
   ([02-CLASSIFIER.md §7](02-CLASSIFIER.md#7-image-триаж)).

## 2. Компоненты

```mermaid
flowchart LR
  U[Посетитель] -->|HTTPS/SSE| W[Виджет + демо-страница L0]
  W --> GW[Gateway HTTP L1]
  GW --> N[L2 normalize/PII]
  N --> C[L3 classifier]
  C --> P[L4 policy]
  P -->|text + envelope + image| A[L5 DSH runtime]
  A -->|skynet_* tools| T[L6 tool gateway]
  T --> D[L7 SkyNet mock domain]
  P --> AU[(L8 audit / state)]
  T --> AU
  A -->|stdio JSON-RPC| A
  CL[classifier/ jev-style :8765 text] -.-> C
  CI[classifier/ jev-style :8766 image] -.-> C
  HL[hosted Jev] -.-> C
  LLM[DeepSeek API] -.-> A
```

Внутренние HTTP-эндпоинты, которыми пользуются только тулы DSH:

- `POST /internal/policy/check` — можно ли вызывать инструмент в этом ходе;
- `POST /internal/tools/:name` — исполнение инструмента; оба требуют `SKAI_INTERNAL_TOKEN`
  и `sessionId`.

## 3. Диаграммы последовательностей

### 3.1 Консультация

```mermaid
sequenceDiagram
  participant U as Посетитель
  participant G as Gateway L1/L2
  participant C as L3 classifier
  participant P as L4 policy
  participant D as L5 DSH
  U->>G: POST /api/chat (SSE)
  G->>C: state + 7 questions
  C-->>G: verdict (intent, confidence, signals)
  G->>P: verdict + session state
  P-->>G: decision=answer + envelope + allowed tools
  G->>D: session/query(text + envelope)
  D-->>G: session.event assistant/message
  G-->>U: SSE status/assistant/actions/done
```

### 3.2 Подключение по адресу (кейс)

```mermaid
sequenceDiagram
  participant U as Посетитель
  participant P as L4 policy
  participant D as L5 DSH
  participant T as L6 gateway
  participant S as L7 domain
  U->>P: «Ленина 42 кв 15»
  P->>D: envelope(intent=sales.availability)
  D->>T: skynet_check_address
  T->>S: проверка СПб, дома, технологии
  S-->>T: connected/fiber/1000, address_ref
  T-->>D: address_ref + статус
  D->>T: skynet_list_tariffs(address_ref)
  T-->>D: все тарифы + available/reason
  D-->>U: 1–2 варианта + вопросы про семью
  U->>D: фото наклейки роутера
  D->>T: skynet_router_lookup(model)
  T-->>D: спецификация + verdict
  D->>T: skynet_create_application(consent)
  T-->>D: заявка + условия
  D-->>U: итог + ссылка в ЛК
```

### 3.3 Авария и ETA первым сообщением

```mermaid
sequenceDiagram
  participant U as Посетитель
  participant P as L4 policy
  participant S as L7 status
  participant D as L5 DSH
  Note over U: первый ход, адрес известен из контекста сайта
  U->>P: сообщение
  P->>S: service_status(address_ref) + complaint score
  S-->>P: official outage, eta
  P-->>U: SSE notice(текст+ETA) ДО ответа модели
  P->>D: envelope с фактом аварии
  D-->>U: ответ, учитывающий аварию
```

### 3.4 Эскалация

```mermaid
sequenceDiagram
  participant U as Посетитель
  participant P as L4 policy
  participant D as L5 DSH
  participant T as L6 gateway
  U->>P: «позовите человека»
  P->>P: consent token (авто при intent=dialog.operator)
  P->>D: envelope(consent, priority)
  D->>T: skynet_escalate_to_operator
  T-->>D: ticket id + ETA очереди
  D-->>U: карточка эскалации
```

## 4. Границы доверия

| Граница | Что пересекает | Контроль |
|---|---|---|
| Браузер → L1 | текст, фото, action-id, sessionId | размер, тип, rate-limit, CSRF-токен сессии, sanitize |
| L2 → L3 | текст без PII | только редактированный текст; PII-vault не покидает стену |
| L4 → L5 | envelope + текст + image-блоки | envelope — служебный, промпт-контракт, запрет цитирования |
| L5 → L6 | вызовы инструментов | internal token, sessionId, allow-list, consent, лимиты |
| L6 → L7 | доменные операции | валидация аргументов, идемпотентность, аудит |
| Разработчик → данные | `content/` | инварианты тестами; изменения через ревью |

## 5. Контракты между слоями

Типы (Phase 2, `src/*/contracts.ts`):

```ts
type Channel = 'web' | 'phone'
interface InboundTurn { sessionId: string; turnId: string; channel: Channel;
  text: string; attachments: AttachmentRef[]; siteContext?: { address?: AddressInput } }
interface Verdict { intent: IntentId; family: Family; confidence: number; language: 'ru'|'en';
  signals: { needsHuman: number; urgency: 0|1|2|3; injection: number; offTopic: number;
             complaint: boolean }; model: string; latencyMs: number }
type Decision = 'answer'|'clarify'|'navigate'|'escalate'|'refuse'|'smalltalk'|'menu'
interface PolicyOutcome { decision: Decision; envelope: Envelope; actions: UiAction[];
  notice?: Notice; consent?: ConsentToken; experiments: Record<string,string> }
interface ToolCall { name: string; sessionId: string; args: unknown; consent?: string }
interface ToolResult { ok: boolean; data?: unknown; error?: { code: string; message: string };
  ui?: UiAction[] }
```

Слой не может вернуть данные вне своего контракта; ошибки — только через `error.code`.
Полная карта точек соприкосновения (все транспорты, реестр кодов, таймауты, тесты) —
[15-INTERFACES.md](15-INTERFACES.md).

## 6. Данные и состояние

| Что | Где | Формат | В git |
|---|---|---|---|
| Демо-данные SkyNet | `content/data/*.json` | JSON | да |
| Таксономия/пороги/эксперименты | `content/*.json` | JSON | да |
| DSH-профиль | `var/dsh-home/profiles/skai` (генерируется) | YAML/JSON | нет |
| Сессии чата | `var/state/sessions/<id>.json` | JSON | нет |
| Тикеты/заявки | `var/state/applications.json`, `var/state/tickets.json` | JSON | нет |
| Счётчики жалоб | `var/state/address_signals.json` | JSON | нет |
| Аудит ходов | `var/audit/turns.jsonl` | JSONL | нет |
| Метрики экспериментов | `var/audit/experiments.jsonl` | JSONL | нет |
| Вложения (фото) | `var/attachments/<id>` | binary | нет |
| Внутренний токен | `var/config/internal-token` | text | нет |
| Классификатор: venv/модель | `classifier/.venv`, `var/classifier` | — | нет |

PII-vault (телефон/email/квартира) живёт только в памяти процесса; на диск — хэши
(см. [03-WALL-POLICY.md](03-WALL-POLICY.md#4-pii)).

## 7. Отказоустойчивость: режимы деградации

| Отказ | Поведение |
|---|---|
| Локальный классификатор недоступен | `auto`: hosted → heuristic; в ответе и аудите `classifier` источник |
| Hosted Jev недоступен / нет ключа | heuristic |
| Все классификаторы недоступны | heuristic (правила) + маркировка, `menu`/эскалация при неуверенности |
| DSH runtime упал | перезапуск (backoff, ≤3 попыток); пользователю — «переподключаюсь», ход в очередь |
| Модель вернула ошибку/таймаут | ход помечается ошибкой, пользователю — извинение + эскалация/повтор |
| Инструмент упал | структурированная ошибка в модель; агент объясняет и предлагает альтернативу |
| Consent отсутствует | инструмент отказывает, агент просит подтверждение |
| Image-модель недоступна | `unavailable`: интервью текстом, фото не дропается |
| Фото не по теме | `drop`: ответ без DSH, инструкция; текстовая ветка продолжается |
| Доменный файл повреждён | gateway не стартует (fail-loud) + `doctor.mjs` |
| Нет `DEEPSEEK_API_KEY` | gateway стартует, `/api/chat` отвечает `503 agent_unavailable` с понятным текстом; тесты — fake runtime |

## 8. Деплой и масштабирование

Демо — один хост:

```
оdn gateway (Node) ── stdio ──> один dsh --profile skai
      │                                  │
      └── classifier (jev-style :8765)   └── DeepSeek API
```

- Gateway — stateless HTTP-процесс + локальное состояние в `var/`; сессии в памяти с
  durable-снимком в JSON.
- DSH runtime — один процесс, много сессий (мультиплексирование по `sessionId`), поэтому
  per-session политика идёт через `exec.agent.sessionId` (не через MCP, где сессия не видна).
- Горизонтальное масштабирование — вне scope; при необходимости: sticky-роутинг сессий,
  внешний state-store, отдельный классификатор-пул, очередь ходов.

## 9. Наблюдаемость

Каждый ход пишет в `var/audit/turns.jsonl`:

```json
{"ts":"2026-11-27T12:00:00.000Z","sessionId":"s_...","turnId":"t_0007",
 "inputSha256":"…","classifier":"local","verdict":{"intent":"sales.availability",
 "family":"sales","confidence":0.91,"signals":{"needsHuman":0.08,"urgency":1,
 "injection":0.0,"offTopic":0.02,"complaint":false}},
 "decision":"answer","tools":["skynet_check_address"],"latency":{"classify":41,
 "agent":6110},"experiments":{"tone_v1":"b"},"outcome":"ok","error":null}
```

Никакого сырого текста и PII — только хэши. Метрики: счётчики по решениям, источникам
классификатора, ошибкам, latency p50/p95, доля fallback/эскалаций (см. [11-OPERATIONS.md](11-OPERATIONS.md)).

## 10. Работа нескольких агентов над репозиторием

Разработка и эксплуатация ведутся несколькими агентами на VPS, которые общаются через файлы
в папке координации (`collab/` + runtime `var/collab/`). Протокол — владение задачей,
атомарный claim, scope путей, handoff, ревью, heartbeat/перехват «зависших» задач — описан
в [13-AGENT-COLLAB.md](13-AGENT-COLLAB.md). Он не влияет на runtime продукта: координация
живёт отдельно от `var/state` и `content/`. Детали VPS (путь, состав агентов, транспорт)
дополняются, когда будут предоставлены; схема файлов стабильна и конфигурируется
`SKAI_COLLAB_DIR`.

## 11. Почему так (ссылки на ADR)

- Стена вокруг DSH, а не внутри: [ADR-0001](adr/0001-wall-layers.md).
- Jev/SystemOne и локальная модель: [ADR-0002](adr/0002-classifier-jev.md).
- Тулы — in-process DSH-плагин, не MCP: [ADR-0003](adr/0003-dsh-plugin-vs-mcp.md).
- Профиль из `dsh-base`+`dsh-sdk-app`+локальный bundle: [ADR-0004](adr/0004-dsh-profile.md).
- Без сборки и npm-зависимостей: [ADR-0005](adr/0005-zero-build.md).
- Mock-домен с адаптерным швом: [ADR-0006](adr/0006-mock-domain.md).
- Фото роутера как image-блок: [ADR-0007](adr/0007-image-router-id.md).
- Затухающий счётчик жалоб: [ADR-0008](adr/0008-complaint-decay.md).
- A/B в envelope: [ADR-0009](adr/0009-ab-in-envelope.md).
- Image-триаж до агента: [ADR-0010](adr/0010-image-triage.md).
- Координация нескольких агентов: [ADR-0011](adr/0011-agent-collab.md).
- Docker и разворот одним скриптом: [ADR-0012](adr/0012-docker-one-script.md).
- Папка и worktree на задачу: [ADR-0013](adr/0013-task-folder-worktree.md).
- Сабагент-ревью до внешнего: [ADR-0014](adr/0014-subagent-review-gate.md).
