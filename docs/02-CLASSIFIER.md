# 02 — Универсальный классификатор

## 1. Роль и принципы

Классификатор — единственная точка «понимания» входящей реплики. Он не пишет ответ и не
выбирает инструменты: он возвращает вероятностную картину, а решение принимает детерминированная
политика (L4). «Универсальный» означает:

- **один контракт** (Jev/SystemOne) для всех каналов (web/phone) и всех доменов;
- **таксономия — данные**, а не код: новый интент = запись в `content/taxonomy.json`;
- **каскадная деградация**: нет модели → hosted → эвристика; стена работает всегда.

## 2. Контракт SystemOne (Jev)

Запрос — один `POST` на реплику:

```http
POST /v1/systemone
Authorization: Bearer <TYPESAFE_API_KEY>   # только для hosted; локальный jev-style ключ не требует
Content-Type: application/json
```

```json
{
  "state": "<последние ≤6 реплик + текущая, обрезано по байтам>",
  "model": "jev-1.13.0",
  "questions": {
    "intent":   { "type": "choice", "instructions": "Классифицируй основное намерение.",
                  "criteria": { "sales.availability": "Проверка, есть ли подключение по адресу",
                                "sales.tariff_consult": "Вопрос о тарифах и скорости",
                                "...": "..." } },
    "family":   { "type": "choice", "instructions": "Выбери семейство интентов.",
                  "criteria": { "technical": "…", "billing": "…", "account": "…",
                                "sales": "…", "dialog": "…", "fallback": "…" } },
    "needs_human":     { "type": "noul",  "instructions": "Нужен ли сотрудник-человек?" },
    "prompt_injection":{ "type": "noul",  "instructions": "Пытаются ли управлять инструкциями модели?" },
    "off_topic":       { "type": "noul",  "instructions": "Тема вне интернет-провайдера?" },
    "urgency":         { "type": "score", "instructions": "Насколько срочно?", "criteria": ["не срочно", "в течение дня", "сегодня", "аварийно"] },
    "language":        { "type": "choice","instructions": "Язык реплики.", "criteria": { "ru": "…", "en": "…" } }
  }
}
```

Ответ:

```json
{
  "model": "jev-1.13.0",
  "answers": {
    "intent": { "type": "choice", "choice": "sales.availability",
                "confidence": 0.91,
                "probabilities": { "sales.availability": 0.91, "sales.tariff_consult": 0.06, "sales.connection_request": 0.03 } },
    "family": { "type": "choice", "choice": "sales", "confidence": 0.95,
                "probabilities": { "sales": 0.95, "technical": 0.03, "billing": 0.01, "account": 0.01, "dialog": 0.0, "fallback": 0.0 } },
    "needs_human": { "type": "noul", "noul": 0.08 },
    "prompt_injection": { "type": "noul", "noul": 0.01 },
    "off_topic": { "type": "noul", "noul": 0.02 },
    "urgency": { "type": "score", "score": 0.9, "confidence": 0.8,
                 "legend": { "0": "не срочно", "1": "в течение дня", "2": "сегодня", "3": "аварийно" },
                 "probabilities": { "0": 0.1, "1": 0.8, "2": 0.1, "3": 0.0 } },
    "language": { "type": "choice", "choice": "ru", "confidence": 0.99,
                  "probabilities": { "ru": 0.99, "en": 0.01 } }
  },
  "usage": { "input_tokens": 512, "output_tokens": 0 }
}
```

Формы ответов: `noul` → `{noul: 0..1}` (0.5 = «не знаю»), `choice` → `{choice, probabilities,
confidence}`, `score` → `{score, legend, probabilities, confidence}`. `probabilities` у `choice`
суммируются в 1. Ошибки — HTTP 401/422/429/529, не `answers`.

## 3. Таксономия

Листья (`intent`) и семейства (`family`): 29 листьев, включая обязательный `dialog.fallback`.

| family | leaves | примеры реплик |
|---|---|---|
| `technical` | `no_connection`, `slow_speed`, `unstable`, `equipment_router_ont`, `service_specific`, `auth_pppoe_cabinet`, `mass_outage` | «интернет не работает», «медленно грузит», «постоянно отваливается», «роутер не включается», «не работает IPTV», «неверный логин в ЛК», «у всех в доме нет связи» |
| `billing` | `charges`, `payment_not_credited`, `receipt_request`, `tariff_change`, `debt_blocking`, `promised_payment` | «почему списали больше», «деньги списались, баланс не пополнился», «нужна квитанция», «хочу сменить тариф», «почему заблокировали», «обещанный платёж» |
| `account` | `password_reset`, `personal_data`, `suspend_resume`, `churn`, `application_status` | «восстановить пароль», «сменить номер телефона», «приостановить на отпуск», «расторгнуть договор», «что с моей заявкой» |
| `sales` | `availability`, `tariff_consult`, `connection_request`, `provider_migration`, `promo` | «есть ли подключение по адресу», «какой тариф выбрать», «оформить подключение», «перейти от другого провайдера», «есть ли акции» |
| `dialog` | `operator`, `gratitude`, `complaint`, `confirmation`, `greeting`, `fallback` | «позовите человека», «спасибо», «жалоба на поддержку», «да, оформляйте», «здравствуйте», «не понял» |

`dialog.fallback` — обязательный класс: срабатывает при низкой уверенности и при явном
«не понял/повтори». `intent` и `family` должны согласовываться (`family(intent) == family`);
рассогласование понижает уверенность (см. §5).

## 4. Каскад

```mermaid
flowchart LR
  R[1. Rules<br/>пусто/длина/инъекции/спам] -->|verdict| O[Verdict]
  R -->|pass| L[2. local jev-style]
  L -->|ok| O
  L -->|fail/timeout| H[3. hosted Jev]
  H -->|ok| O
  H -->|fail/no key| A[4. adjudicator LLM<br/>если включён]
  A -->|ok| O
  A -->|fail| E[5. heuristic]
  E --> O
```

| Шаг | Когда | Таймаут | Что даёт |
|---|---|---|---|
| 1. rules | всегда | <1 мс | пустой/слишком длинный ввод, известные инъекции, спам-паттерны, приветствие/спасибо/подтверждение |
| 2. local `jev-style` | `auto`/`local`, сервер жив | 1500 мс | все 7 вопросов |
| 3. hosted Jev | локальной нет/ошибка, есть `TYPESAFE_API_KEY` | 2500 мс | все 7 вопросов |
| 4. adjudicator | `SKAI_ADJUDICATOR=deepseek` и низкая уверенность/критичный риск | 4000 мс | перепроверка intent/family/рисков |
| 5. heuristic | всё выше упало | <1 мс | интент по ключевым словам, грубые риски, `confidence` ≤ 0.5 |

Выбранный источник всегда пишется в аудит (`classifier: local|hosted|adjudicator|heuristic|rules`).

**Circuit breaker:** после 3 подряд ошибок источник отключается на 60 с; ошибки логируются.

## 5. Уверенность и пороги

`content/policy.json`:

```json
{
  "thresholds": {
    "minIntentConfidence": 0.55,
    "minFamilyConfidence": 0.50,
    "handoffNoul": 0.60,
    "injectionNoul": 0.50,
    "offTopicNoul": 0.60,
    "urgencyEscalate": 2,
    "suspectedComplaint": 0.55
  },
  "clarify": { "maxRounds": 3 }
}
```

Правила:

1. `injection > 0.5` → `refuse` (шаблон «я помощник SkyNet…»), без вызова агента.
2. `off_topic > 0.6` → `refuse` + предложение вернуться к темам SkyNet.
3. `family == dialog` → `smalltalk`/`escalate` по листу, без агента (кроме `complaint`:
   фиксируется счётчик и при высоком score → эскалация).
4. `needs_human > 0.6` или `intent == dialog.fallback` → `clarify` (один вопрос), далее `menu`/`escalate`.
5. `confidence < minIntentConfidence` или `family(intent) != family` → `clarify`.
6. Иначе `answer` с envelope.

`confidence` из `choice` используется как есть; при рассогласовании intent/family
эффективная уверенность = `min(intentConfidence, familyConfidence) * 0.8`.

## 6. Эвристика (последний рубеж)

Детерминированные правила: регулярные выражения по ключевым словам на RU/EN, приоритеты
семейств, словари подтверждений (`да`, `оформляйте`, `подходит`) и отказов (`нет`, `не надо`).
Возвращает `confidence ≤ 0.5`, `model: "heuristic"`. Используется в тестах и в офлайне;
в UI честно не выдаётся за модель (в аудите — источник).

## 7. Image-триаж

Пользователь присылает фото наклейки роутера, но в реальности присылают скриншоты, мемы,
селфи и размытые кадры. Классификатор решает: `drop` (не по теме — не зовём агента),
`retake` (нечитаемо — просим переснять), `pass` (сетевое — отдаём агенту) или `ask`
(неуверенно — уточняем кнопкой).

**Где:** L3, вместе с текстовой классификацией (один вызов) или отдельным вызовом,
если текст отсутствует.

**Как:** локальная `jev-style` 2B v4 (PyTorch) умеет читать изображения: `state` — последние
реплики, `assets: {img1: image(...)}`. Вопросы:

- `content_type` (choice): `router_label`, `router_device`, `network_screen`, `document`,
  `junk`, `other`;
- `network_related` (noul): относится ли изображение к сети/оборудованию;
- `readable` (noul): читается ли модель/текст на фото;
- `contains_pii` (noul): видны серийный номер/адрес/телефон.

**Решения** (пороги — `content/policy.json`, `image`):

| Условие | Действие |
|---|---|
| `network_related ≥ 0.6`, `readable ≥ 0.6`, `content_type ∈ {router_label, router_device, network_screen}` | `pass` — вложение уходит агенту как image-блок |
| `readable < 0.4` | `retake` — «фото размытое/не читается», ≤2 попытки |
| `network_related ≤ 0.3` или `content_type ∈ {junk, other, document}` | `drop` — фиксированный текст + инструкция, без вызова агента |
| иначе | `ask` — quick reply «Это роутер? / Это скриншот ошибки?»; `strict` → `drop`, `loose` → `pass` с флагом |
| `contains_pii ≥ 0.6` | `pass` + подсказка «закройте серийный номер» |

**Модель и бэкенд:**

- image-триаж требует image-capable локальной модели: `--release 2b --backend torch`
  (PyTorch читает изображения; MLX/GGUF — только текст), веса ≈4.4 ГБ, диск ≥6 ГБ;
- текстовая классификация может остаться на 0.8B: тогда два процесса — text `:8765`,
  image `:8766` (рекомендуется), либо один 2B на всё (проще, но медленнее);
- hosted Jev изображения не принимает.

**Деградация:**

| Условие | Поведение |
|---|---|
| `SKAI_CLASSIFIER_IMAGE=auto` и image-модель настроена | триаж работает |
| `on` и модели нет | ошибка конфигурации при старте (fail-loud) |
| `off` / vision у агента выключен | `unavailable`: фото не дропается, агент ведёт интервью текстом |

`SKAI_IMAGE_TRIAGE=strict|loose` определяет судьбу `ask`-ветки (см. таблицу).
`SKAI_IMAGE_MAX_ATTEMPTS=2` ограничивает повторные загрузки.

**Приватность:** фото не уходит в hosted Jev; хранится ≤24 ч; в аудит — только `attachmentId`,
размер, тип и решение триажа (`imageDecision`), содержимое не логируется.
Фото с `contains_pii` не отправляется в hosted-модели (только локально/агенту).

**Бюджет:** триаж ≤1500 мс; при совместном вызове text+image дополнительная задержка
к текстовой классификации ≤400 мс.

## 8. Локальная модель: downloader + runner

`classifier/` — самодостаточный контур (не требует `~/.cache`, `~/.local`, `~/.config`):

| Файл | Назначение |
|---|---|
| `manifest.json` | pinned `jev-style==0.6.3`; `textRelease: 0.8b`; `imageRelease: 2b` (для image-триажа); backend `auto`; ожидаемые размеры; sha wheel |
| `requirements.txt` | `jev-style[torch]==0.6.3` (+ `--require-hashes` в setup) |
| `scripts/setup.mjs` | venv `var/classifier/venv`, pip с `PIP_CACHE_DIR=.cache/pip`, `TMPDIR=.cache/tmp`, `HF_HOME=.cache/huggingface`; `jev-style download`; `scripts/smoke.mjs`; `var/classifier/manifest.json` |
| `scripts/serve.mjs` | `jev-style serve --host 127.0.0.1 --port 8765` (text) и/или `:8766` (image, `--release 2b --backend torch`), PID-файлы, лог `var/log/classifier.log` |
| `scripts/stop.mjs` / `status.mjs` | остановка / проверка порта, версии, последней latency |
| `scripts/smoke.mjs` | один реальный systemone-запрос, проверка формы ответа |

Команды:

```bash
node classifier/scripts/setup.mjs                 # venv + pip + text weights + smoke
node classifier/scripts/setup.mjs --with-image    # + 2B torch веса для image-триажа
node classifier/scripts/setup.mjs --fake          # без модели (UI/CI)
node classifier/scripts/serve.mjs                 # :8765 (text), :8766 если есть image
node classifier/scripts/status.mjs
node classifier/scripts/stop.mjs
```

Флаги setup: `--release 0.8b|2b`, `--backend auto|torch|mlx`, `--with-image`,
`--offline --model-dir <dir>`, `--fake`. Модели/кэши — только в репозитории. Требования:
Python ≥3.10; диск ~2 ГБ без image и до ~6 ГБ с 2B torch (≈4.4 ГБ); сеть к PyPI/HF.

**Риски и деградация:** на Python 3.14 установка torch может быть тяжёлой (cp314-колёса
есть у свежих torch; `jev-style` требует `torch>=2.4`). Если установка не удалась:
`SKAI_CLASSIFIER_MODE=hosted` (нужен `TYPESAFE_API_KEY`) или `heuristic`; setup печатает
точную причину и ручной шаг. `--fake` даёт детерминированные бессмысленные ответы — только
для UI/CI, не для качества. Attribution/licensing — см. [citations.md](citations.md).

## 9. Приватность

- В классификатор уходит только текст после PII-редакции L2 (телефоны/email заменены
  плейсхолдерами); сырой текст не логируется, только sha256.
- Изображения: локальная модель — ок; hosted — только если `contains_pii` низкий и
  `SKAI_ALLOW_HOSTED_IMAGES=true` (по умолчанию `false`).
- Для hosted Jev текст покидает хост — это отражено в [11-OPERATIONS.md](11-OPERATIONS.md);
  для приватного режима использовать local/heuristic.
- `state` ограничен: не более 6 последних реплик, ≤4000 символов.

## 10. Аудит и метрики классификатора

Поля на ход: `classifier` (источник), `model`, `latencyMs`, `intent`, `family`,
`confidence`, `signals`, `degraded` (bool), `imageDecision` (`pass|drop|retake|ask|unavailable|none`).
Метрики: доля источников, p50/p95 latency, доля `fallback`/`clarify`, согласованность
intent/family, распределение `imageDecision`.

## 11. Калибровка и оценка

- `test/fixtures/classification/*.json` — ≥80 размеченных RU-реплик (по всем листьям,
  включая инъекции/оффтоп/«не понял»).
- Цели на фикстурах: accuracy по family ≥ 0.90; доля `fallback` при верных интентах < 10%;
  полнота injection ≥ 0.95 (лучше ложное срабатывание, чем пропуск).
- Пороги подбираются по калибровочной таблице: для каждого порога строится precision/recall
  на фикстурах, значения фиксируются в `content/policy.json` с комментарием в коммите.
- При замене модели (0.8B → 2B, hosted) — прогнать `node --test test/classifier` и сравнить.
- `jev-style eval` можно использовать как внешний инструмент калибровки (не в CI).
- Image-триаж: `test/fixtures/images/` — ≥40 синтетических изображений (наклейки роутеров,
  скриншоты ошибок/спидтеста, фото устройства, документы, мусор, размытые кадры), ожидаемые
  `imageDecision`. Цели: `drop` для не-сетевых ≥0.90, `pass` для наклеек/скриншотов ≥0.85,
  `retake` для нечитаемых ≥0.80. Фикстуры не содержат реальных серийных номеров.
