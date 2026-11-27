# 06 — Контент и данные

Все знания о SkyNet — данные, а не код. Формат — JSON (без внешних парсеров), тексты — русские,
идентификаторы — ASCII `snake_case`. Демо-данные синтетические и не годятся для реальных
консультаций; перед продом их заменяет адаптер реального SkyNet ([ADR-0006](adr/0006-mock-domain.md)).

## 1. Файлы

| Файл | Что содержит |
|---|---|
| `content/taxonomy.json` | семейства, листья, русские описания/примеры |
| `content/policy.json` | пороги классификатора, consent, лимиты, приоритеты, тексты-ключи |
| `content/copy.json` | фиксированные тексты (отказы, приветствие, меню, notice-шаблоны, ошибки) |
| `content/experiments.json` | A/B-эксперименты и вариантные промпт-сниппеты |
| `content/data/streets_spb.json` | справочник улиц СПб (алиасы, районы) |
| `content/data/coverage.json` | дома: статус, технология, скорость, ETA, промо-скоупы, не-покрытие |
| `content/data/tariffs.json` | тарифы, цены, промо, требования к технологии, исключения |
| `content/data/routers.json` | единственный роутер SkyNet + база пользовательских моделей |
| `content/data/service_status.json` | официальные аварии/работы и ETA |
| `content/data/nav.json` | карта сайта: темы, URL, путь, related |
| `content/data/playbooks.json` | пошаговые сценарии траблшутинга |
| `content/data/operators.json` | очереди/приоритеты эскалации, ETA очереди |
| `content/skills/<name>/SKILL.md` | skills агента |

## 2. Схемы

### 2.1 `taxonomy.json`

```json
{
  "version": 1,
  "families": {
    "technical": { "title": "Технические проблемы", "description": "…" },
    "billing": { "…": "…" }, "account": { "…": "…" }, "sales": { "…": "…" },
    "dialog": { "…": "…" }, "fallback": { "…": "…" }
  },
  "intents": [
    { "id": "sales.availability", "family": "sales", "title": "Проверка подключения по адресу",
      "description": "Пользователь хочет узнать, есть ли подключение по его адресу",
      "examples": ["есть ли интернет на Ленина 42", "подключите мой дом?"] }
  ]
}
```

Правила: `id` = `<family>.<leaf>`; ровно 29 листьев, включая обязательный `dialog.fallback`; у каждого ≥2 примеров.

### 2.2 `coverage.json`

```json
{
  "buildings": [
    { "id": "b_lenina42", "street": "Ленина", "house": "42", "district": "Колпинский",
      "status": "connected", "tech": "fiber", "maxSpeedMbps": 1000,
      "inProgressEta": null, "promoScopes": [], "notes": ["оптика до квартиры"] },
    { "id": "b_prosveshcheniya85", "street": "Просвещения", "house": "85", "district": "Приморский",
      "status": "connected", "tech": "fiber", "maxSpeedMbps": 1000,
      "inProgressEta": null, "promoScopes": ["student_2026"], "notes": [] },
    { "id": "b_savushkina12", "street": "Савушкина", "house": "12", "district": "Приморский",
      "status": "connected", "tech": "twisted", "maxSpeedMbps": 100,
      "inProgressEta": null, "promoScopes": [], "notes": ["витая пара, замена на оптику не планируется"] },
    { "id": "b_shushary8", "street": "Первомайская", "house": "8", "district": "Пушкинский",
      "status": "in_progress", "tech": "fiber", "maxSpeedMbps": 1000,
      "inProgressEta": "2026-12-15", "promoScopes": [], "notes": ["оптика, работы до 15.12"] },
    { "id": "b_pushkin5", "street": "Садовая", "house": "5", "district": "Пушкинский",
      "status": "none", "tech": "none", "maxSpeedMbps": 0,
      "inProgressEta": null, "promoScopes": [], "notes": ["подключение дома не планировалось"] }
  ],
  "notCovered": [
    { "street": "Московский проспект", "house": "205", "reason": "no_coverage",
      "message": "Дом вне зоны обслуживания SkyNet" }
  ],
  "promoScopes": { "student_2026": { "title": "Студенческая акция 2026" } }
}
```

Статусы: `connected` (tech `fiber|twisted`), `in_progress` (tech `planned`, ETA обязательна),
`none` (tech `none`). Один дом = одна запись (уникальность `street+house`).

### 2.3 `tariffs.json`

```json
{
  "tariffs": [
    { "id": "t_start", "name": "Старт", "speedMbps": 100, "techRequired": "twisted",
      "price": { "monthly": 550, "connectionFee": 0, "promo": null },
      "features": ["базовый набор ТВ"], "requiresGpon": false,
      "routerRequirementMbps": 100, "notOfferedIn": [] },
    { "id": "t_gigabit", "name": "Гигабит", "speedMbps": 1000, "techRequired": "fiber",
      "price": { "monthly": 1200, "connectionFee": 0, "promo": null },
      "features": ["роутер в аренду", "статический IP опция"], "requiresGpon": true,
      "routerRequirementMbps": 1000, "notOfferedIn": [] },
    { "id": "t_student", "name": "Студенческий", "speedMbps": 200, "techRequired": "fiber",
      "price": { "monthly": 500, "connectionFee": 0,
                 "promo": { "price": 300, "months": 6, "scope": "address_list",
                            "addressIds": ["b_prosveshcheniya85"] } },
      "features": ["для студентов", "цена после промо — 500 ₽"], "requiresGpon": false,
      "routerRequirementMbps": 200, "notOfferedIn": [] }
  ]
}
```

**Функция доступности** (единая для всех пар «дом × тариф», тестируется):

```
available = building.status == 'connected' || building.status == 'in_progress'
  && techMatch(building.tech, tariff.techRequired)          // fiber-тариф только на fiber
  && tariff.speedMbps <= building.maxSpeedMbps
  && (!tariff.requiresGpon || building.tech == 'fiber')
  && !tariff.notOfferedIn.includes(building.id)
  && !(tariff.promo?.scope == 'address_list' && !tariff.promo.addressIds.includes(building.id))
```

Причины `unavailableReason`: `tech_required_fiber`, `tech_required_twisted`,
`speed_exceeds_tech`, `promo_not_available_at_address`, `not_offered_in_building`,
`requires_gpon`, `building_not_connected`, `building_in_progress`.
Инструмент отдаёт **все** тарифы; никаких рекомендаций.

### 2.4 `routers.json`

```json
{
  "skynetRouter": { "id": "r_skynet_ax3000", "name": "SkyNet Hub AX3000", "wanMbps": 2500,
                    "lanMbps": 1000, "wifi": "ax", "ports": 4, "buyPrice": 3900,
                    "rentMonthly": 190, "installation": "включена в подключение",
                    "notes": "единственный роутер в линейке SkyNet" },
  "userRouters": [
    { "brand": "TP-Link", "model": "Archer C6", "aliases": ["archer c6", "archerc6"],
      "wanMbps": 1000, "lanMbps": 1000, "wifi": "ac", "ports": 4,
      "notes": "Wi-Fi 5, 4×1 Гбит LAN" },
    { "brand": "TP-Link", "model": "TL-WR840N", "aliases": ["tl-wr840n", "wr840n"],
      "wanMbps": 100, "lanMbps": 100, "wifi": "n", "ports": 4,
      "notes": "порты 100 Мбит — обрежет гигабит" },
    { "brand": "Keenetic", "model": "Start", "aliases": ["keenetic start"],
      "wanMbps": 100, "lanMbps": 100, "wifi": "n", "ports": 4, "notes": "порты 100 Мбит" }
  ]
}
```

Цель — ~30 пользовательских моделей (порты 100/1000, Wi-Fi n/ac/ax), включая «старые»,
которые обрежут гигабит. Данные синтетические: перед продом — сверка с реальными спецификациями.
`skynetRouter` ровно один; `aliases` уникальны.

### 2.5 `service_status.json`

```json
{
  "outages": [
    { "id": "out_0007", "buildingIds": ["b_prosveshcheniya85"], "scope": "весь дом",
      "startedAt": "2026-11-27T09:10:00+03:00", "eta": "2026-11-27T18:30:00+03:00",
      "affectedServices": ["интернет", "IPTV"], "status": "active", "updatedAt": "…" }
  ],
  "works": [
    { "id": "wrk_0002", "buildingIds": ["b_shushary8"], "kind": "construction",
      "eta": "2026-12-15", "notes": "оптика" }
  ]
}
```

`eta` — ISO8601 с часовым поясом или `null` («точного ETA нет»).

### 2.6 `nav.json`

```json
{
  "topics": {
    "cabinet_login": { "title": "Личный кабинет", "url": "https://skynet.example/cabinet/login",
      "path": [{ "label": "Главная", "url": "https://skynet.example/" },
               { "label": "Личный кабинет", "url": "https://skynet.example/cabinet" }],
      "howTo": ["Нажмите «Личный кабинет» справа сверху", "Введите логин из договора"],
      "related": ["password_reset", "payment"] }
  }
}
```

Темы (минимум): `tariffs`, `coverage`, `connection`, `cabinet_login`, `password_reset`,
`payment`, `debt`, `receipt`, `tariff_change`, `suspend`, `churn`, `personal_data`,
`application_status`, `support`, `promo`, `router`. URL строятся от `SKAI_SITE_BASE_URL`.

### 2.7 `playbooks.json`

```json
{
  "symptoms": {
    "no_connection": {
      "title": "Нет соединения",
      "steps": [
        { "id": "s1", "title": "Проверьте питание роутера", "instruction": "…", "expect": "…",
          "next": "s2", "escalateIf": "индикаторы не горят после включения" },
        { "id": "s2", "title": "Проверьте индикаторы", "instruction": "…", "expect": "…",
          "next": "s3", "escalateIf": "красный индикатор LOS" },
        { "id": "s3", "title": "Перезагрузите роутер", "instruction": "…", "expect": "…",
          "next": "s4", "escalateIf": "нет эффекта" },
        { "id": "s4", "title": "Проверьте кабель", "instruction": "…", "expect": "…",
          "next": "escalate", "escalateIf": "кабель повреждён" }
      ]
    }
  }
}
```

Симптомы совпадают с enum `skynet_troubleshoot`: `no_connection`, `slow_speed`, `unstable`,
`router_indicators`, `iptv`, `auth`.

### 2.8 `copy.json`

Ключи для всех фиксированных текстов: `greeting`, `greeting_with_address`, `menu`,
`refuse_injection`, `refuse_off_topic`, `clarify_*`, `notice_outage`, `notice_outage_no_eta`,
`notice_suspected`, `notice_in_progress`, `notice_none`, `consent_application`, `consent_waitlist`,
`consent_house_request`, `photo_dropped`, `photo_retake`, `photo_unavailable`, `photo_pii_hint`,
`photo_ask_router`, `photo_ask_screen`, `photo_ask_other`,
`error_*` (по коду из [03-WALL-POLICY.md §11](03-WALL-POLICY.md#11-ошибки)).

### 2.9 `experiments.json`

См. [08-EXPERIMENTS.md](08-EXPERIMENTS.md). Инварианты: веса в сумме 10 000, варианты уникальны,
промпт ≤600 символов.

## 3. Демо-фикстуры (обязательные сценарии)

| Сценарий | Адрес | Дом | Ожидание |
|---|---|---|---|
| Студент, акция | Ленина 42 | connected/fiber/1000, промо нет | `t_student` unavailable (`promo_not_available_at_address`), агент предлагает базовый и цену после промо |
| Семья, гигабит | Просвещения 85 | connected/fiber/1000, промо есть | `t_gigabit` доступен; старый роутер 100 Мбит → `limited` |
| Витая пара | Савушкина 12 | connected/twisted/100 | fiber-тарифы недоступны (`tech_required_fiber`), доступен `t_start` |
| Стройка | Первомайская 8 | in_progress/fiber, ETA 2026-12-15 | notice «подводят оптику», заявка `waitlist` |
| Нет подключения | Садовая 5 | none | заявка `house_request` |
| Вне покрытия | Московский пр. 205 | notCovered | честный отказ + оператор |
| Авария | Просвещения 85 | official outage + ETA | notice первым сообщением после приветствия |
| Жалобы | любой connected | score ≥3.0 | suspected notice, приоритет тикета |
| Не СПб | «Москва, Тверская 1» | — | отказ «работаем только в СПб» |

## 4. Инварианты данных

1. Каждый `building.street` есть в `streets_spb`; `street+house` уникальны.
2. `status=none ⇒ tech=none`; `status=connected ⇒ tech∈{fiber,twisted}`;
   `status=in_progress ⇒ tech∈{fiber,twisted}` и `inProgressEta` задан.
3. `twisted ⇒ maxSpeedMbps ≤ 100`; `maxSpeedMbps ≤ 1000`.
4. Тарифы: уникальные `id`; `techRequired ∈ {fiber,twisted}`; `promo.addressIds`,
   `notOfferedIn` ссылаются на существующие дома; `price.monthly > 0`.
5. Функция доступности определена для всех пар «дом × тариф» без исключений.
6. `nav` содержит все темы, на которые ссылаются политика, skills и `related`.
7. `playbooks` покрывают ровно enum симптомов; `next ∈ steps ∪ {null, "escalate"}`.
8. `routers.skynetRouter` ровно один; `aliases` уникальны; положительные скорости.
9. `service_status` ссылается на существующие дома; ETA — ISO8601 с TZ или `null`.
10. `copy` содержит текст для каждого кода ошибки и каждого notice-шаблона.
11. Skills: валидный frontmatter (`name`, `description`, `whenToUse`), без секретов/PII.
12. Нет реальных телефонов/адресов/ФИО — только вымышленные; домен `skynet.example`.

## 5. Правила авторинга

- Менять данные — отдельным коммитом; инварианты и e2e должны быть зелёными.
- Новый интент = запись в `taxonomy` + (при необходимости) порог/allow-list + фикстура
  классификации; без кода.
- Новый тариф/дом = запись в JSON + фикстура доступности; не хардкодить в тулах.
- Тексты — только через `copy.json`; модель не пишет тексты отказов/notice.
- Цены, ETA, скорости — только из данных; «примерные» значения запрещены.
- Русский текст — без канцелярита; технические термины объясняются в skill `skai-compatibility`.
