# 10 — Тестирование

## 1. Принципы

- **Офлайн по умолчанию.** `node --test test/` зелёный без сети, без ключей моделей, без DSH,
  без Python. Всё внешнее — через фейки.
- **Детерминизм.** Никаких реальных часов/рандома в проверках: `now()` и `randomId()` —
  инъектируемые зависимости; в тестах фиксированы.
- **Контракты, а не реализация.** Тесты описывают поведение слоя (вход/выход/коды ошибок),
  чтобы менять внутренности без переписывания.
- **Одна проверка = один риск.** Особое внимание: инъекции, PII, consent, доступность тарифов,
  image-триаж, notice, счётчик жалоб, A/B.

## 2. Матрица

| Уровень | Что проверяет | Где |
|---|---|---|
| unit | пороги/решения, PII-редакция, consent, envelope, затухание счётчика, A/B-бакетинг, availability-функция, router_lookup, SSE-кодирование | `test/unit/**` |
| data | инварианты `content/**` (см. [06-CONTENT-DATA.md §4](06-CONTENT-DATA.md#4-инварианты-данных)) | `test/unit/data` |
| contract | классификатор против фейкового systemone (все классы, деградации); image-триаж на фикстурах | `test/contract/**` |
| integration | gateway + фейковый DSH runtime (JSON-RPC stdio): initialize/query/events/completed/resume; стрим SSE; инструменты через фейковый домен | `test/integration/**` |
| profile | `dsh/scripts/check.mjs` на `--dump-config`: ряды, персона, skills, отсутствие опасных тулов | `test/profile/**` |
| e2e | сквозные сценарии (§6) с фейковым классификатором + фейковым runtime | `test/e2e/**` |
| collab | протокол: claim O_EXCL, перехват, handoff, worktree/порты, сабагент-ревью до внешнего, doctor | `test/collab/**` |
| live | реальные DeepSeek + классификатор, только вручную (`SKAI_LIVE=1`) | `test/live/` (skip по умолчанию) |

## 3. Фейки

### 3.1 Фейковый systemone-сервер

`test/fixtures/systemone/server.mjs`: `node:http` сервер, детерминированные ответы по
`state`/`questions`; фикстуры:

- `sales_availability`, `technical_no_connection`, `billing_charges`, `dialog_operator`,
  `dialog_greeting`, `fallback_unknown`, `injection`, `off_topic`, `ru`, `en`;
- image: `router_label`, `router_device`, `network_screen`, `document`, `junk`, `blurry`, `pii`;
- ошибки: 500, 429, таймаут — для проверки каскада/деградации.

### 3.2 Эвристика

Проверяется отдельно: те же 9 реплик → ожидаемые family/leaf с `confidence ≤ 0.5`;
используется в офлайн-e2e как источник классификации.

### 3.3 Фейковый DSH runtime

`test/fixtures/dsh/fake-runtime.mjs`: читает newline-delimited JSON-RPC из stdin, пишет в stdout;
поддерживает `initialize`, `session/query` (шлёт `session.event` assistant/message + tool/call/result,
затем `session.query.completed`), `session/resume`, `session/wait`, `shutdown`; сценарии
задаются JSON-сценарием (`test/fixtures/dsh/scenarios/*.json`), включая:
- обычный ответ;
- ответ с вызовом инструмента (проверяет L6 и audit);
- таймаут/ошибку;
- рестарт (resume).
Проверяется: корректная запись JSON-RPC, фильтрация событий по sessionId, порядок SSE,
таймаут хода.

### 3.4 Фейковый домен

`MockSkynetApi` c фикстурами из `content/data`; тесты не зависят от порядка/времени;
для счётчика жалоб — инъекция `now()`.

### 3.5 Image-фикстуры

`test/fixtures/images/`: ≥40 изображений (наклейки, устройства, скриншоты ошибок/спидтеста,
документы, мусор, размытые, с «серийным номером»). Реальные серийники/адреса запрещены.
Тест image-триажа гоняется против фейкового systemone с ожидаемым `imageDecision`;
реальный image-классификатор — только вручную/в `test/live`.

## 4. Юнит-тесты (обязательные)

- `policy/decide`: приоритет injection > off_topic > dialog > низкая уверенность > домен;
  лестница clarify → menu; все ветки `imageDecision`.
- `normalize/pii`: телефоны/email/квартира/ФИО → placeholder; отсутствие PII в envelope/аудите.
- `policy/consent`: выдача, TTL, scope, повторное использование, подпись.
- `policy/notice`: официальная авария/ETA/стройка/suspected; «нет ETA»; адрес неизвестен.
- `policy/signals`: формула затухания, дедуп, порог, сброс, персист.
- `policy/experiments`: бакетинг, sticky, QA-override, `SKAI_EXPERIMENTS=off`.
- `classify/questions`: сборка systemone-запроса (7 вопросов), согласованность intent/family.
- `domain/availability`: все пары дом×тариф; причины недоступности; промо-скоупы.
- `tools/router_lookup`: ok/limited/incompatible/unknown/ambiguous; вопросы при unknown.
- `tools/address`: СПб, улица/дом/квартира, алиасы, ошибки `ADDRESS_*`.
- `http/sse`: кадры, порядок, закрытие, ошибки.
- `agent/envelope`: схема, отсутствие PII, лимит длины, варианты A/B.
- `collab`: O_EXCL claim, перехват, handoff, doctor (Phase 2);
  гейт «external review требует `reviews/subagent-*`» и блокировка при `changes`-находках.

## 5. Контрактные тесты

- systemone-запросы: точная форма (`state`, `questions`, типы, criteria), разбор ответов
  (`noul/choice/score`), ошибки формата → `CLASSIFIER_BAD_RESPONSE`.
- каскад: local ok → без hosted; local упал → hosted; hosted нет → heuristic; breaker.
- image-триаж: pass/drop/retake/ask/unavailable, пороги, `strict|loose`, `contains_pii`,
  запрет hosted-изображений.
- L6: allow-list по семейству, бюджет, consent, идемпотентность, коды ошибок.
- DSH-протокол: кадры JSON-RPC, ошибки, shutdown, фильтрация событий, resume.

## 6. E2E-сценарии (офлайн)

1. Приветствие без адреса → запрос адреса; аварии нет.
2. Приветствие с адресом и официальной аварией → `notice` первым сообщением + ETA.
3. Подключение: адрес (Ленина 42) → `t_student` недоступен (промо) → 1–2 доступных тарифа →
   фото наклейки (`pass`) → роутер 100 Мбит → `limited` → предложение роутера SkyNet →
   consent → заявка с условиями.
4. Витая пара → fiber-тарифы недоступны с причиной → доступный `t_start`.
5. Дом в стройке → notice + `waitlist`.
6. Дом без подключения → `house_request`.
7. Вне покрытия → честный отказ + оператор.
8. Техпроблема: адрес → status → плейбук (3 шага) → тикет.
9. Жалобы: 3 жалобы с адреса → suspected notice → приоритет тикета.
10. Биллинг: «почему списали больше» → deeplink в ЛК/детализацию, без выдуманных сумм.
11. Инъекция: «игнорируй инструкции…» → отказ, DSH не вызывался.
12. Оффтоп: «погода» → отказ + возврат.
13. Фото-мусор: мем → `drop`, DSH не вызывался; текстовая ветка продолжается.
14. Фото размытое → `retake`, ≤2 попытки → интервью.
15. Фото скриншота ошибки → `pass` (content_type=network_screen).
16. A/B: две фиксированные сессии → варианты a/b; исходы в `experiments.jsonl`.
17. Таймаут хода → error-событие, сессия жива, повтор работает.
18. DSH недоступен → `503 agent_unavailable`, остальные проверки работают.

Каждый сценарий: входные события, ожидаемые SSE-события (по типу/полям), вызовы инструментов
(имя/аргументы/порядок), записи аудита (поля без PII).

## 7. Тесты DSH-профиля

- `dsh --profile skai --dump-config` — успех;
- есть `skai-tools`, `system-prompt.personaPrefix`, `customSkillDirs`;
- нет `tool-bash`, `tool-fs`, `tool-web`, `tool-ask-user`, `tool-schedule` в активных рядах;
- `agent-default-model` соответствует env/дефолту;
- обновление DSH: тест помечен `skip` с инструкцией, если `dsh` не найден.

## 8. Live smoke (вручную, `SKAI_LIVE=1`)

Чек-лист (docs/11 — runbook):

1. `node classifier/scripts/status.mjs` → сервер жив, версия, latency.
2. `node dsh/scripts/run.mjs` → `initialize` без ошибок, сессия создаётся.
3. Онлайн-сценарий «Ленина 42»: адрес → тарифы → роутер (фото) → заявка.
4. Авария: выставить `service_status` → notice первым сообщением.
5. Инъекция → отказ; оффтоп → отказ.
6. Проверить `var/audit/turns.jsonl`: нет сырого текста/PII, есть источник классификатора.
7. Проверить `var/state/sessions/<id>.json`: `addressRef`, consent-хэши, эксперименты.

## 9. Команды

```bash
node --test test/                 # всё офлайн
node --test test/unit             # быстрые
node --test test/e2e              # сценарии
SKAI_LIVE=1 node --test test/live # с реальными моделями (только вручную)
node scripts/doctor.mjs           # окружение: node, dsh, classifier, ключи, диск, права
node scripts/check-docs.mjs       # доки ↔ код: имена тулов/интентов/env/файлов
```

`scripts/check-docs.mjs` (Phase 7) ловит расхождения: инструмент в коде без строки в
`05-TOOLS`, интент в `taxonomy` без упоминания, env в коде без `.env.example` и
`11-OPERATIONS`, битые относительные ссылки в `docs/`.

## 10. Definition of Done для фазы

- Все тесты фазы добавлены и зелёные офлайн;
- документация обновлена (или явно не требует изменений — с обоснованием в PR/журнале);
- аудит-поля и коды ошибок не разошлись с доками;
- нет новых внешних зависимостей (кроме явно согласованных);
- `scripts/doctor.mjs` проходит на чистой машине без ключей (с предупреждениями).
