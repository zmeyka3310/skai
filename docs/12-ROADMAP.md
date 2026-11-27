# 12 — Дорожная карта и приёмка

## 1. Статус

**Phase 1 — документация (текущая).** Код не пишется до ревью доков.
Каждая следующая фаза начинается только после приёмки предыдущей.

## 2. Фазы

### Phase 1 — документация

**Deliverables:** `docs/00–15`, `docs/adr/0001–0014`, `README.md`, `.env.example`,
`docs/REVIEW.md`, `docs/citations.md`.

**Acceptance:**

- все документы на месте; перекрёстные ссылки рабочие;
- решения, пороги, схемы, env и тексты зафиксированы (не «TBD», кроме явно отложенного);
- `docs/REVIEW.md` заполнен; пользователь подтвердил решения или дал правки.

**Стоп.** Код — только после одобрения.

### Phase 2 — контракты, данные, домен

**Deliverables:** `content/**` (taxonomy, policy, copy, experiments, data, skills —
каркас), `src/domain` (mock SkyNet), `src/contracts`, `test/unit/data`, `test/unit/domain`,
`scripts/collab.mjs` (папка+worktree+порты) + `collab/` скелет, `scripts/doctor.mjs`,
**Docker-скелет**: `docker/{gateway.Dockerfile,compose.yaml}`, `deploy/{install,status,logs,smoke}.sh`.

**Acceptance:** инварианты данных зелёные; availability-функция покрыта всеми парами
дом×тариф; router_lookup/address-валидация покрыты тестами; collab-протокол (claim/перехват/
handoff/worktree/порты/doctor) и гейт «внешнее ревью требует сабагент-ревью» покрыты тестами.

### Phase 3 — классификатор и модель

**Deliverables:** `src/classify` (каскад, systemone-клиент, heuristic, questions), `src/normalize`
(PII), `classifier/**` (setup/serve/status/smoke, manifest, requirements),
`docker/classifier.Dockerfile` + сервис в compose, фейковый systemone + image-фикстуры,
`test/contract/classifier`.

**Acceptance:** каскад и деградации зелёные; image-триаж pass/drop/retake/ask/unavailable;
фикстуры классификации (≥80) и изображений (≥40) проходят с заданными порогами;
`--fake` работает без модели; документация по установке проверена на чистой машине.

### Phase 4 — полный DSH setup

**Deliverables:** `dsh/profile`, `dsh/plugin` (11 тулов + pre-execute), `dsh/persona.md`,
`content/skills`, `dsh/scripts/{setup,check,run}.mjs`, фейковый DSH runtime,
`test/profile`, `test/integration/agent`.

**Acceptance:** `check.mjs` зелёный; `--dump-config` содержит нужные ряды и не содержит
опасных; плагин грузится, тулы видны; envelope/image-блоки/стрим/таймаут/resume проверены
на фейковом runtime.

### Phase 5 — стена и gateway

**Deliverables:** `src/edge`, `src/policy` (decisions, consent, notice, signals, experiments),
`src/http` (chat SSE, session, action, feedback, internal, static), `src/audit`, `src/agent`
(stdio JSON-RPC клиент), e2e-сценарии 1–18.

**Acceptance:** все e2e зелёные; консент/лимиты/аудит; счётчик жалоб и notice; A/B-детерминизм;
`SKAI_EXPERIMENTS=off`; health/version.

### Phase 6 — виджет, демо, фото

**Deliverables:** `apps/gateway/web/**` (виджет, демо, маскот), `POST /api/attachments`,
фото-флоу с image-триажом, 👍/👎, dev-эндпоинты экспериментов, live smoke;
`deploy/{update,uninstall}.sh`, профиль `tls` (Caddy), проверка one-script на чистом VPS.

**Acceptance:** демо-сценарий §4 проходит в браузере; видео/скриншоты; a11y-чек;
CSP/санитизация; live-прогон с ключом (если доступен).

### Phase 7 — голосовой шов, хардненинг, синхронизация

**Deliverables:** `src/channels/contracts`, `NullTranscriber`, `docs/09` актуализирован,
`scripts/check-docs.mjs`, ротация логов, security-чек, финальный acceptance;
`deploy/systemd/*` и `install.sh --native`.

**Acceptance:** `node --test test/` + `check-docs` зелёные; `doctor.mjs` на чистой машине;
отчёт о верификации (что проверено/что нет); docs соответствуют коду.

## 3. Definition of Done (общий)

- Тесты фазы зелёные офлайн; live — по возможности.
- Документация обновлена; решения — в ADR/`decisions/`.
- Нет новых внешних зависимостей без согласования.
- Нет PII/секретов в аудите и координации.
- `scripts/doctor.mjs` проходит; `check-docs.mjs` не находит расхождений.
- `deploy/install.sh` на чистом VPS поднимает сервис и проходит `smoke.sh`.

## 4. Демо-сценарий (приёмка кейса)

1. Открыть демо-страницу, нажать маскота.
2. «Здравствуйте! Хочу подключить интернет» → приветствие + запрос адреса.
3. «Ленина 42, квартира 15» → статус дома + все тарифы; «Студенческий» недоступен
   (акция не действует по адресу) → базовый тариф + цена после промо.
4. «Нас четверо, играем, смотрим 4K» → гигабит + объяснение.
5. «У меня старый роутер, вот фото» → фото → image-триаж `pass` → модель прочитана →
   «порты 100 Мбит обрежут скорость в 10 раз» → предложение SkyNet Hub AX3000.
6. «Да, оформляйте с роутером» → consent-карточка → заявка с условиями + ссылка в ЛК.
7. Ветка аварии: адрес Просвещения 85 → notice с ETA первым сообщением.
8. Ветка «нет подключения»: Садовая 5 → заявка на подключение дома.
9. Ветка «не работает» → траблшутинг → тикет.
10. «Позовите человека» → тикет; инъекция/оффтоп → отказ.

## 5. Будущее (после первой поставки)

- Реальный адаптер SkyNet (покрытие/тарифы/CRM), авторизация ЛК.
- Голосовой канал (whisper) по шву [09-VOICE.md](09-VOICE.md).
- A/B «глубокой персоны» через два runtime-профиля.
- RAG по базе знаний и FAQ.
- Мультиагентность в рантайме (DSH subagents) — отдельное решение.
- Горизонтальное масштабирование gateway/классификатора.
