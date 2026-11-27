# 05 — Инструменты (контракты)

## 1. Общий контракт

Все 11 инструментов зарегистрированы плагином `@skai/dsh-skynet` и исполняются через L6:

```
POST /internal/tools/:name
Authorization: Bearer <SKAI_INTERNAL_TOKEN>
{ "sessionId": "s_…", "args": { … }, "consent": "…?" }
→ { "ok": true, "data": { … }, "ui": [UiAction…]? }
→ { "ok": false, "error": { "code": "…", "message": "…" } }
```

Правила:

- `sessionId` обязателен и совпадает с `exec.agent.sessionId`; иначе `SESSION_MISMATCH`.
- L6 проверяет: семейство последнего вердикта → allow-list (таблица §2), бюджет хода
  (≤6 вызовов, один инструмент ≤2), consent для мутаций, схему аргументов, rate-limit.
- Аргументы — только структурированные; свободный текст в аргументах не исполняется.
- Ошибки стабильные: `TOOL_DENIED`, `TOOL_ARGS_INVALID`, `SESSION_MISMATCH`, `BUDGET_EXCEEDED`,
  `CONSENT_INVALID`, `CONSENT_USED`, `NOT_FOUND`, `ADDRESS_*`, `UNKNOWN_SYMPTOM`,
  `IDEMPOTENT_REPLAY`, `DOMAIN_ERROR`.
- Любой вызов и результат (без PII) пишутся в аудит: `name, sessionId, argsHash, ok, code, ms`.
- Мутации идемпотентны: повтор с теми же ключами возвращает существующий результат
  (`IDEMPOTENT_REPLAY` + данные), а не создаёт дубль.

## 2. Allow-list по семейству

| family | инструменты |
|---|---|
| `sales` | `skynet_check_address`, `skynet_list_tariffs`, `skynet_tariff_details`, `skynet_router_lookup`, `skynet_skynet_router_offer`, `skynet_get_service_status`, `skynet_site_navigation`, `skynet_create_application`, `skynet_get_application_status`, `skynet_escalate_to_operator` |
| `technical` | `skynet_check_address`, `skynet_get_service_status`, `skynet_troubleshoot`, `skynet_site_navigation`, `skynet_escalate_to_operator`, `skynet_submit_feedback` |
| `billing` | `skynet_site_navigation`, `skynet_get_application_status`, `skynet_escalate_to_operator`, `skynet_submit_feedback` |
| `account` | `skynet_site_navigation`, `skynet_get_application_status`, `skynet_escalate_to_operator` |
| `dialog` | `skynet_escalate_to_operator`, `skynet_site_navigation` |
| `fallback` / `menu` | `skynet_site_navigation`, `skynet_escalate_to_operator` |

Продолжение сценария допускается: если в сессии есть `addressRef`, к `technical` также
разрешены `skynet_list_tariffs`/`skynet_tariff_details` (пользователь может спросить про смену
тарифа в контексте проблемы). Решение фиксируется в аудите (`allowedBy: "continuation"`).

## 3. Адрес: правила

Аргументы `check_address`: `street`, `house`, `apartment` — все обязательны.

- Город фиксирован: **Санкт-Петербург**. Упоминание другого города → `ADDRESS_CITY`
  (бот честно говорит, что SkyNet работает только в СПб).
- `street`: нормализация (регистр, ё→е, сокращения `ул./пр./пер./ш./б-р/наб./пл.`) и сверка
  со справочником `content/data/streets_spb.json`; допускаются алиасы.
- `house`: `42`, `42А`, `42 к1`, `42 лит А` — нормализуется, но не «додумывается».
- `apartment`: `^\d{1,4}[а-я]?$`; уходит в PII-vault; в DSH стабильно живёт только `addressRef`
  (улица+дом). В результате инструмента `display` содержит квартиру — только для подтверждения
  пользователем; в аудит не пишется.
- `addressRef` = `b_<hash8>`; один и тот же дом → один ref.

## 4. Инструменты

### 4.1 `skynet_check_address`

```json
args:  { "street": "Ленина", "house": "42", "apartment": "15" }
data:  {
  "addressRef": "b_1f3a9c02",
  "normalized": { "city": "Санкт-Петербург", "street": "Ленина", "house": "42", "apartment": "15" },
  "display": "СПб, ул. Ленина, д. 42, кв. 15",
  "coverage": { "covered": true, "reason": null },
  "building": {
    "status": "connected",            // connected | in_progress | none
    "tech": "fiber",                  // fiber | twisted | none
    "maxSpeedMbps": 1000,
    "inProgressEta": null
  },
  "promoScopes": ["student_2026"],
  "notes": ["Дом подключён по оптике"]
}
```

Вне покрытия: `{ "coverage": { "covered": false, "reason": "street|house|city", "message": "…" }, "addressRef": null }`.
Ошибки: `ADDRESS_CITY`, `ADDRESS_STREET_UNKNOWN`, `ADDRESS_HOUSE_UNKNOWN`, `ADDRESS_APT_INVALID`.

### 4.2 `skynet_list_tariffs`

```json
args: { "addressRef": "b_1f3a9c02" }
data: {
  "addressRef": "b_1f3a9c02",
  "building": { "status": "connected", "tech": "fiber", "maxSpeedMbps": 1000 },
  "count": 9,
  "tariffs": [
    { "id": "t_gigabit", "name": "Гигабит", "speedMbps": 1000, "techRequired": "fiber",
      "price": { "monthly": 1200, "promo": null },
      "available": true, "unavailableReason": null,
      "features": ["Wi-Fi роутер в аренду", "Статический IP опция"] },
    { "id": "t_student", "name": "Студенческий", "speedMbps": 200, "techRequired": "fiber",
      "price": { "monthly": 500, "promo": { "price": 300, "months": 6, "scope": "address_list" } },
      "available": false, "unavailableReason": "promo_not_available_at_address" },
    { "id": "t_start", "name": "Старт", "speedMbps": 100, "techRequired": "twisted",
      "price": { "monthly": 550, "promo": null }, "available": true, "unavailableReason": null }
  ]
}
```

**Ключевое:** инструмент возвращает **все** тарифы, включая недоступные с причиной. Никаких
рекомендаций, сортировок «лучшее» и фильтров: выбор и аргументация — за агентом.
Причины: `tech_required_fiber`, `speed_exceeds_tech`, `promo_not_available_at_address`,
`not_offered_in_building`, `requires_gpon`.

### 4.3 `skynet_tariff_details`

```json
args: { "tariffId": "t_gigabit" }
data: { "id": "t_gigabit", "name": "Гигабит", "speedMbps": 1000, "techRequired": "fiber",
        "price": { "monthly": 1200, "connectionFee": 0, "promo": null },
        "features": [...], "routerRequirementMbps": 1000, "contractNotes": "…" }
```
Кэшируется в пределах хода; ошибка `NOT_FOUND`.

### 4.4 `skynet_router_lookup`

Определяет, «пойдёт ли» роутер пользователя под скорость.

```json
args: { "model": "TP-Link Archer C6", "speedMbps": 1000 }
data: {
  "known": true,
  "match": { "brand": "TP-Link", "model": "Archer C6", "aliases": ["archer c6", "archerc6"],
             "wanMbps": 1000, "lanMbps": 1000, "wifi": "ac", "ports": 4,
             "notes": "Wi-Fi 5, 4×1 Гбит LAN" },
  "verdict": "ok",                 // ok | limited | incompatible | unknown
  "maxSpeedMbps": 1000,
  "ratio": 1.0,
  "reason": "Порты и Wi-Fi выдерживают 1000 Мбит",
  "questionsIfUnknown": []
}
```

Правила вердикта: `ratio = min(wanMbps, lanMbps) / speedMbps`;
`ok` при ratio ≥ 0.9, `limited` при ratio ≥ 0.3, иначе `incompatible`.
Неоднозначная строка → `ambiguous: [{brand, model}]`; неизвестная → `known:false, verdict:"unknown"` +
`questionsIfUnknown`: «Какая скорость LAN-портов (100 Мбит / 1 Гбит)?», «Какой Wi-Fi (5/6)?»,
«Сколько устройств подключаете по кабелю?». Wi-Fi стандарт влияет на пояснение, но не на
вердикт по кабелю.

### 4.5 `skynet_skynet_router_offer`

```json
args: {}
data: { "id": "r_skynet_ax3000", "name": "SkyNet Hub AX3000", "wanMbps": 2500, "lanMbps": 1000,
        "wifi": "ax", "ports": 4, "buyPrice": 3900, "rentMonthly": 190,
        "installation": "включена в подключение", "notes": "один роутер в линейке SkyNet" }
```

### 4.6 `skynet_get_service_status`

```json
args: { "addressRef": "b_1f3a9c02" }
data: {
  "addressRef": "b_1f3a9c02",
  "officialOutage": { "active": true, "scope": "весь дом", "eta": "2026-11-27T18:30:00+03:00",
                      "affectedServices": ["интернет", "IPTV"], "startedAt": "…", "updatedAt": "…" },
  "suspectedOutage": { "active": false, "score": 0.8, "threshold": 3.0, "lastComplaintAt": null },
  "inProgress": null
}
```
ETA — только из данных; `null` = «точного ETA нет».

### 4.7 `skynet_troubleshoot`

```json
args: { "symptom": "no_connection", "addressRef": "b_1f3a9c02", "step": "s2" }
data: {
  "symptom": "no_connection", "playbookId": "pb_no_connection",
  "step": { "id": "s2", "title": "Проверьте индикаторы на роутере",
            "instruction": "…", "expect": "…", "next": "s3", "escalateIf": "…" },
  "progress": { "index": 2, "total": 4 }
}
```
Симптомы: `no_connection`, `slow_speed`, `unstable`, `router_indicators`, `iptv`, `auth`.
Агент не перескакивает шаги и не выдумывает команды; «красные флаги» (не лезть в ONT) — в skill.

### 4.8 `skynet_site_navigation`

```json
args: { "topic": "cabinet_login" }        // или { "query": "где посмотреть детализацию" }
data: { "topic": "cabinet_login", "title": "Личный кабинет",
        "url": "https://skynet.example/cabinet/login",
        "path": [{ "label": "Главная", "url": "https://skynet.example/" },
                 { "label": "Личный кабинет", "url": "https://skynet.example/cabinet" }],
        "howTo": ["Нажмите «Личный кабинет» справа сверху", "Введите логин из договора"],
        "related": [{ "topic": "password_reset", "title": "Восстановление пароля", "url": "…" }] }
```
При неоднозначном `query` → `{ "candidates": [{topic,title,url}] }`. Базовый URL —
`SKAI_SITE_BASE_URL`.

### 4.9 `skynet_create_application`

```json
args: {
  "kind": "connect",                 // connect | waitlist | house_request
  "addressRef": "b_1f3a9c02",
  "tariffId": "t_gigabit",
  "routerChoice": "skynet",          // "own" | "skynet"
  "contactRef": "c_7d1e",
  "consent": "<consent_token>"
}
data: {
  "applicationId": "a_20261127_0012", "kind": "connect", "status": "new",
  "createdAt": "…",
  "summary": { "address": "СПб, ул. Ленина, д. 42, кв. 15", "tariff": "Гигабит, 1000 Мбит, 1200 ₽/мес",
               "router": "SkyNet Hub AX3000 (аренда 190 ₽/мес)", "installWindow": "1–3 рабочих дня" },
  "nextSteps": ["Перезвоним для подтверждения", "Статус — в личном кабинете"]
}
```
- `kind=connect` требует `tariffId`; доступность тарифа перепроверяется на момент создания.
- `kind=waitlist` — дом `in_progress`; `kind=house_request` — дом `none`.
- Идемпотентность: `sha256(sessionId|addressRef|kind|tariffId)`; повтор → `IDEMPOTENT_REPLAY`.
- Без валидного consent → `CONSENT_INVALID`.

### 4.10 `skynet_get_application_status`

```json
args: { "applicationId": "a_20261127_0012" }   // или { "contactRef": "c_7d1e" }
data: { "applications": [{ "id": "a_20261127_0012", "kind": "connect", "status": "scheduled",
                           "updatedAt": "…", "summary": { … } }] }
```
`status`: `new | scheduled | in_progress | done | cancelled`.

### 4.11 `skynet_escalate_to_operator`

```json
args: { "reason": "technical_unresolved", "summary": "…", "contactRef": "c_7d1e",
        "priority": "high", "consent": "<consent_token>" }
data: { "ticketId": "tk_000145", "priority": "high", "queue": { "position": 3, "etaMinutes": 12 },
        "createdAt": "…" }
```
`reason`: `technical_unresolved | billing_dispute | complaint | churn | legal | other`.
`priority` по умолчанию из политики (см. [03-WALL-POLICY.md §8](03-WALL-POLICY.md#8-эскалация-и-приоритеты)).
`summary` — резюме от агента (≤500 символов), без PII.

### 4.12 `skynet_submit_feedback` (опционально, Phase 6)

```json
args: { "turnId": "t_0007", "rating": 1, "comment": null }
data: { "ok": true }
```
Не влияет на решение хода; пишется в аудит/эксперименты.

## 5. Фото роутера: поток

```mermaid
sequenceDiagram
  participant U as Пользователь
  participant W as Виджет
  participant G as Gateway
  participant D as DSH-агент
  U->>W: «не знаю модель, вот фото»
  W->>G: POST /api/attachments (image)
  G-->>W: attachmentId
  W->>G: POST /api/chat {text, attachmentId}
  G->>G: image-триаж (drop / retake / pass / ask)
  alt pass
    G->>D: session/query (text + image-блок)
  else drop или retake
    G-->>U: фиксированный текст + инструкция/повторное фото (без DSH)
  end
  D->>D: читает модель на наклейке
  D->>G: skynet_router_lookup(model, speedMbps)
  G-->>D: спецификация + verdict
  D-->>U: «Порты 100 Мбит — обрежет 1000 до 100. Нужен роутер SkyNet…»
```

Если модель не читается: агент просит фото крупнее/другой ракурс (1 повтор), затем переходит
к интервью (порты/Wi-Fi) и `unknown`-ветке. Пользователю всегда доступна кнопка «Ввести модель
вручную». Если фото не по теме (мем, селфи, документ) — стена отбрасывает его до агента
([03-WALL-POLICY.md §13](03-WALL-POLICY.md#13-image-триаж-решения-l4)), текстовая ветка
продолжается.

## 6. Тексты описаний для модели

Правила (из [tool-design]): описание — что делает и что возвращает; правила параметров — на
параметрах; без внутренних механизмов и маркеров; не дублировать одно и то же в описании
и в параметрах; компактные результаты (id + поля, без простыней). Пример:

```js
defineTool({
  name: 'skynet_list_tariffs',
  description: 'Вернуть ВСЕ тарифы по адресу с пометкой доступности и причиной недоступности. '
    + 'Решение, что предложить, принимает агент; инструмент не рекомендует и не фильтрует.',
  parameters: { addressRef: { type: 'string', required: true,
    description: 'addressRef из skynet_check_address' } },
  output: { schema: { type: 'object' }, render: (_a, v) => [{ type: 'text', text: JSON.stringify(v) }] },
  async execute(args, exec) { /* PEP-клиент L6 */ },
})
```
