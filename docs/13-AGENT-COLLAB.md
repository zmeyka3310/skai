# 13 — Координация нескольких агентов через файлы на VPS

Этот документ описывает, как несколько агентов работают над **репозиторием** (разработка и
эксплуатация) на VPS и общаются через файлы в папке координации. Это не runtime-архитектура
продукта: агенты продукта (DSH) обсуждаются в [04-DSH.md](04-DSH.md). Если позже понадобится
мультиагентность **в рантайме** (например, DSH subagents), это будет отдельное решение —
см. §10.

Детали VPS (путь, состав агентов, транспорт, расписание) будут предоставлены позже; протокол
ниже стабилен и настраивается через env. Незаполненные места помечены **TBD**.

## 1. Принципы

1. **Один владелец на задачу.** В любой момент у задачи ровно один агент-владелец.
2. **Scope путей.** Задача объявляет, какие файлы/каталоги она меняет; вне scope — только чтение.
3. **Атомарные записи.** Никаких «дописываний в общий файл»: временный файл в той же папке →
   `rename`. Журналы — append-only (один писатель на файл).
4. **Файлы — источник истины.** Доска задач, claim'ы, ревью и решения живут в файлах; чат/переписка
   вторичны.
5. **Провал задачи не блокирует остальных.** Брошенный claim истекает по TTL и перехватывается
   с записью в журнал.
6. **Ревью до done.** Ни одна задача не закрывается без ревью вторым агентом.
7. **Без секретов и PII** в папке координации.

## 2. Раскладка

```
collab/                        # git-tracked: общая доска и история
  README.md                    # короткая инструкция для агента (ссылка на этот документ)
  agents/<agent>.md            # профиль агента: роль, зона, текущий фокус
  tasks/T-0001-<slug>.md       # карточка задачи (frontmatter + текст)
  tasks/T-0001/journal-*.md    # append-only журнал хода работы (по агенту/дате)
  reviews/T-0001-<agent>.md    # вердикт ревьюера
  decisions/D-0001-<slug>.md   # решения (ADR-lite), на которые ссылаются задачи
var/collab/                    # gitignored: runtime-состояние координации
  claims/T-0001.lock           # атомарный claim (JSON)
  status/<agent>.json          # heartbeat: задача, ветка, commit, ts
  inbox/<agent>/*.md           # входящие сообщения (потребляются и уходят в archive/)
  archive/                     # обработанные inbox-сообщения и старые claim'ы
  locks/                       # служебные блокировки (миграции, генераторы)
```

`SKAI_COLLAB_DIR` переопределяет `collab/` (если на VPS папка вынесена вне репозитория);
runtime-состояние всегда рядом: `<collab>/.state` либо `var/collab/` (выбирается в setup).
Папка координации не пересекается с runtime-состоянием продукта (`var/state`, `var/audit`).

## 3. Идентичность агента

`collab/agents/<agent>.md`:

```markdown
---
agent: agent-a
host: vps-1
capabilities: [backend, classifier, docs]
focus: [T-0001, T-0004]
joined: 2026-11-27T10:00:00Z
---
Коротко: чем занимаюсь, чего не трогаю, как со мной связаться (inbox).
```

`agent` — `[a-z0-9-]{1,32}`, уникален; совпадает с `SKAI_AGENT_ID`. Агент без профиля
не берёт задачи (кроме чтения и ревью по приглашению).

## 4. Карточка задачи

```markdown
---
id: T-0001
title: Image-триаж в классификаторе
status: todo            # todo | claimed | in_progress | review | blocked | done | cancelled
owner: null
scope:                  # эксклюзивные пути записи
  - src/classify/**
  - content/policy.json
  - docs/02-CLASSIFIER.md
depends_on: []
acceptance:
  - "drop/retake/pass/ask покрыты юнит-тестами"
  - "e2e: мем не доходит до DSH"
branch: task/T-0001
created: 2026-11-27T10:00:00Z
updated: 2026-11-27T10:00:00Z
---
## Контекст
Ссылки на docs/…
## План
## Заметки / handoff
## Доказательства
Тесты, логи, скриншоты (пути, не байты).
```

Правила:

- `scope` — минимальный; смежные правки — новая задача или согласование через inbox.
- `acceptance` — проверяемые пункты; ревьюер закрывает задачу только по ним.
- `depends_on` — задачи должны быть `done` до claim.
- Карточка меняется только владельцем или ревьюером (и только поля `status/owner/updated`
  и раздел «Заметки»); журнал — append-only, чтобы не конфликтовать.

## 5. Жизненный цикл

```mermaid
stateDiagram-v2
  [*] --> todo
  todo --> claimed: claim (O_EXCL lock)
  claimed --> in_progress: первый коммит/запись
  in_progress --> blocked: внешняя блокировка
  blocked --> in_progress: разблокировано
  in_progress --> review: acceptance выполнен + evidence
  review --> in_progress: changes (ревьюер)
  review --> done: approve + merge
  claimed --> todo: отказ/истечение claim
  in_progress --> todo: handoff
  done --> [*]
```

### 5.1 Claim

Атомарно создать `var/collab/claims/<id>.lock` с `O_CREAT|O_EXCL|O_WRONLY`, содержимое:

```json
{"taskId":"T-0001","agent":"agent-a","pid":1234,"host":"vps-1",
 "ts":"2026-11-27T10:02:11Z","scope":["src/classify/**"]}
```

- Успех → `status: claimed`, `owner: agent-a`, запись в журнал `journal-<ts>-agent-a.md`.
- Файл существует и свежий (`now - ts < SKAI_COLLAB_CLAIM_TTL_MIN`) → отказ: «задача занята».
- Файл существует и протух → агент пишет в `var/collab/inbox/<owner>/stale-<ts>.md`,
  переименовывает старый lock в `archive/claims/<id>-<ts>.json`, создаёт новый; в журнал —
  строка о перехвате (кто, когда, почему).
- Задача в статусе `review|done|cancelled` — claim запрещён.

### 5.2 Heartbeat

`var/collab/status/<agent>.json` обновляется каждые ≤5 минут:

```json
{"agent":"agent-a","taskId":"T-0001","branch":"task/T-0001",
 "lastCommit":"abc1234","ts":"2026-11-27T10:07:00Z","state":"in_progress"}
```

`scripts/collab.mjs doctor` проверяет: протухшие claim'ы, расхождение `status`/lock,
агенты без heartbeat, задачи в `review` без ревьюера.

### 5.3 Handoff

Агент, который не может продолжить, обязан:

1. дописать `journal-<ts>-<agent>.md`: что сделано, какие файлы изменены, что осталось,
   известные проблемы, следующий шаг;
2. поставить `status: todo` и `owner: null`;
3. удалить lock;
4. положить сообщение в `inbox` следующего владельца (если известен).

### 5.4 Review

Ревьюер — другой агент (не автор). Файл `reviews/T-0001-<reviewer>.md`:

```markdown
---
task: T-0001
reviewer: agent-b
verdict: changes      # approve | changes
date: 2026-11-27T11:00:00Z
---
## Проверено
- [x] scope соблюдён
- [x] acceptance выполнен
- [x] docs обновлены
- [x] тесты/линт зелёные
## Замечания
```

`approve` → владелец (или ревьюер) ставит `done`, merge; `changes` → `in_progress`,
owner остаётся/меняется, замечания — в журнал.

## 6. Сообщения между агентами

Inbox — файлы `var/collab/inbox/<agent>/<ts>-<from>-<slug>.md`:

```markdown
---
from: agent-b
to: agent-a
ts: 2026-11-27T10:20:00Z
task: T-0001
kind: question   # question | handoff | review-request | decision | fyi
---
Текст. Ссылки на файлы репозитория, не байты.
```

Правила: адресат читает inbox при старте и каждые N минут, обрабатывает и переносит в
`archive/` (ack). Секреты/PII запрещены. Сообщения не заменяют карточку задачи.

## 7. Запись файлов и git

- Атомарная запись: `<file>.tmp.<pid>` → `fsync` → `rename`; права — обычные.
- Append-only журналы и `*.jsonl` — один писатель (владелец задачи).
- Git: одна задача = одна ветка `task/T-000N`; коммиты `T-000N: <кратко>`; маленькие коммиты;
  запрещён force-push общих веток; merge только после `approve`.
- Перед коммитом: `node --test test/`, проверка секретов, отсутствие `var/` в индексе.
- Конфликт «два агента хотят один файл» → координатор (или автор более ранней задачи)
  устанавливает порядок в карточках; при равенстве — новый task с явной зависимостью.

## 8. Команды (`scripts/collab.mjs`, Phase 2)

```bash
node scripts/collab.mjs init                       # создать collab/ и var/collab/
node scripts/collab.mjs register --agent agent-a --host vps-1
node scripts/collab.mjs list                       # доска: статусы/владельцы
node scripts/collab.mjs claim T-0001               # атомарный claim
node scripts/collab.mjs heartbeat                  # обновить status
node scripts/collab.mjs note T-0001 "…"            # append в journal
node scripts/collab.mjs handoff T-0001 --to agent-b
node scripts/collab.mjs review T-0001 --verdict approve
node scripts/collab.mjs inbox                      # показать/архивировать входящие
node scripts/collab.mjs doctor                     # протухшие claim'ы, рассинхрон
```

Без внешних зависимостей; работает на общем FS (VPS) и поверх git-клона.

## 9. Ограничения и отказоустойчивость

| Риск | Мера |
|---|---|
| два claim одновременно | `O_EXCL` + повторная проверка после записи |
| брошенная задача | TTL claim + `doctor` + перехват с журналом |
| частичная запись | temp+rename; битый файл виден `doctor` и не считается валидным |
| расхождение часов | TTL с запасом; все времена UTC ISO8601; `doctor` предупреждает о скачке |
| потеря VPS/диска | `collab/` в git; `var/collab/` восстанавливается (claim'ы протухают) |
| «умный» агент вне протокола | ревью и scope-проверка при merge; правки вне scope откатываются |
| утечка секретов | запрет в протоколе + pre-commit проверка (Phase 2) |

## 10. Что будет добавлено позже (TBD)

- адрес VPS и путь к репозиторию/папке координации;
- состав агентов, роли и расписание;
- транспорт (общий FS, git, rsync) и аутентификация;
- при необходимости — runtime-мультиагентность DSH (subagents) как отдельное решение,
  не через этот протокол.

## 11. Связь с фазами

- **Phase 1:** этот документ + `collab/README.md`.
- **Phase 2:** `scripts/collab.mjs`, `collab/` скелет, тесты протокола (claim/перехват/doctor).
- **Phase 3+:** каждая задача разработки — карточка `T-000N` со scope и acceptance;
  ревью — обязательный шаг перед `done`.
