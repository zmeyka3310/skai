# 13 — Координация нескольких агентов через файлы на VPS

Несколько агентов работают над **репозиторием** на VPS и общаются через файлы папки
координации. Каждая задача получает **свою папку** — и в координации, и в рабочем дереве
(git worktree). Это не runtime-архитектура продукта: агенты продукта (DSH) — в
[04-DSH.md](04-DSH.md). Runtime-мультиагентность (DSH subagents), если понадобится, —
отдельное решение (§11).

Детали VPS (путь, состав агентов, транспорт, расписание) будут предоставлены позже; протокол
стабилен и настраивается через env. Незаполненные места помечены **TBD**.

## 1. Принципы

1. **Одна задача = одна папка.** Карточка, журнал, доказательства и ревью живут внутри
   `collab/tasks/T-000N-<slug>/`; рабочее дерево — отдельная папка `worktrees/T-000N/`.
2. **Один владелец на задачу.** В любой момент у задачи ровно один агент-владелец.
3. **Scope путей.** Задача объявляет изменяемые файлы/каталоги; вне scope — только чтение.
4. **Атомарные записи.** Временный файл в той же папке → `rename`; журналы — append-only.
5. **Файлы — источник истины.** Доска, claim'ы, ревью, решения — в файлах.
6. **Провал задачи не блокирует остальных.** Брошенный claim истекает по TTL и перехватывается.
7. **Ревью до done.** Ни одна задача не закрывается без ревью вторым агентом.
8. **Без секретов и PII** в папке координации.

## 2. Раскладка

```
collab/                                  # git-tracked: доска и история
  README.md                              # короткая инструкция
  agents/<agent>.md                      # профиль агента
  tasks/T-0001-<slug>/                   # ПАПКА ЗАДАЧИ
    TASK.md                              # карточка (frontmatter + текст)
    journal/<ts>-<agent>.md              # append-only журнал работы
    evidence/                            # тесты/логи/скриншоты (пути, не байты в git)
    reviews/<reviewer>.md                # вердикты ревью
    notes/<ts>-<agent>.md                # handoff/вопросы, не вошедшие в журнал
  decisions/D-0001-<slug>.md             # решения (ADR-lite)
worktrees/T-0001/                        # рабочее дерево задачи (git worktree, gitignored)
var/collab/                              # runtime-состояние координации (gitignored)
  claims/T-0001.lock                     # атомарный claim (JSON)
  status/<agent>.json                    # heartbeat
  ports/T-0001.json                      # выделенные порты задачи
  inbox/<agent>/*.md                     # входящие (потом archive/)
  archive/                               # обработанные inbox и старые claim'ы
```

`SKAI_COLLAB_DIR` переопределяет `collab/`; `SKAI_TASKS_DIR` — `worktrees/`
(на VPS можно `SKAI_TASKS_DIR=/srv/skai-tasks`); runtime-состояние — `var/collab/`.
Папка координации не пересекается с runtime продукта (`var/state`, `var/audit`).

## 3. Рабочая папка задачи

Рекомендуемый режим для параллельных агентов — **отдельный git worktree на задачу**:

```
worktrees/T-0001/          ← git worktree add -b task/T-0001
  (полная копия репозитория, своя ветка)
```

Правила:

- worktree создаётся при claim и удаляется при `done`/`cancelled` (`git worktree remove`);
  ветка остаётся до merge;
- агент работает **только** в своей папке задачи; общий клон — read-only (чтение доков/соседей);
- `.env` в worktree — свой (не коммитится), секреты не копируются между задачами;
- тесты/серверы — на **выделенных портах** задачи (`var/collab/ports/T-0001.json`,
  диапазон по номеру задачи), чтобы параллельные прогоны не конфликтовали;
- если VPS не позволяет worktree (общий FS без git) — режим `--no-worktree`:
  работа в общем клоне под claim, scope обязателен, конфликты — через координатора.

## 4. Карточка задачи

`collab/tasks/T-0001-<slug>/TASK.md`:

```markdown
---
id: T-0001
title: Image-триаж в классификаторе
status: todo            # todo | claimed | in_progress | self_review | review | blocked | done | cancelled
owner: null
scope:
  - src/classify/**
  - content/policy.json
  - docs/02-CLASSIFIER.md
depends_on: []
acceptance:
  - "drop/retake/pass/ask покрыты юнит-тестами"
  - "e2e: мем не доходит до DSH"
branch: task/T-0001
worktree: worktrees/T-0001
ports: [8787, 8765]
created: 2026-11-27T10:00:00Z
updated: 2026-11-27T10:00:00Z
---
## Контекст
Ссылки на docs/…
## План
## Итог
Ссылки на evidence/ и коммиты.
```

`status/owner/updated` меняет владелец или ревьюер; журнал — append-only, чтобы не
конфликтовать.

## 5. Жизненный цикл

```mermaid
stateDiagram-v2
  [*] --> todo
  todo --> claimed: claim (O_EXCL lock + worktree + ports)
  claimed --> in_progress: первый коммит
  in_progress --> blocked: внешняя блокировка
  blocked --> in_progress: разблокировано
  in_progress --> self_review: acceptance + evidence + сабагент-ревью
  self_review --> in_progress: findings (blocking)
  self_review --> review: сабагент-ревью пройдено
  review --> in_progress: changes
  review --> done: approve + merge + cleanup worktree
  claimed --> todo: отказ/истечение claim
  in_progress --> todo: handoff (worktree сохраняется)
```

### 5.1 Claim

1. Проверить `status` (только `todo|blocked`), `depends_on` (все `done`), свежесть чужого lock.
2. Атомарно создать `var/collab/claims/T-0001.lock`
   (`O_CREAT|O_EXCL|O_WRONLY`): `{taskId, agent, pid, host, ts, scope}`.
3. `git worktree add -b task/T-0001 worktrees/T-0001` (или `--no-worktree`).
4. Выделить порты: `var/collab/ports/T-0001.json` (атомарно; если занят — следующий диапазон).
5. `status: claimed`, `owner`, журнал `journal/<ts>-<agent>.md`.

Lock свежий (`now - ts < SKAI_COLLAB_CLAIM_TTL_MIN`, 30 мин) → отказ «задача занята».
Протух → inbox старому владельцу, старый lock в `archive/`, создание нового + запись
о перехвате. `review|done|cancelled` — claim запрещён.

### 5.2 Heartbeat

`var/collab/status/<agent>.json` каждые ≤5 минут:
`{agent, taskId, branch, worktree, lastCommit, ts, state}`.

### 5.3 Сабагент-ревью (обязательно до внешнего ревью)

**Правило:** прежде чем отдать задачу внешнему ревьюеру (человеку или другому агенту),
владелец обязан провести ревью сабагентом в свежем контексте. Это ловит слепые зоны автора
и фиксирует, что проверка была.

Как:

1. Владелец запускает сабагента (DSH `subagent`/`subagent_fork` или внешний агент) с
   промптом: путь к папке задачи, `git diff main...task/T-0001`, acceptance из карточки,
   ссылки на `docs/`, что проверить (scope, тесты, PII, контракты из
   [15-INTERFACES.md](15-INTERFACES.md), доки).
2. Сабагент работает в **read-only** (не меняет код), возвращает структурированный отчёт.
3. Отчёт сохраняется: `reviews/subagent-<agent>-<ts>.md`:

```markdown
---
task: T-0001
reviewer: subagent-<name>
kind: subagent        # обязательный маркер
verdict: pass         # pass | changes  (changes = есть blocking findings)
date: 2026-11-27T10:45:00Z
---
## Что проверял
- diff, acceptance, тесты, доки, контракты T02/T05/T06
## Findings
- [blocking] … (файл:строка, почему)
- [non-blocking] …
## Что запускал
- `node --test test/…`
```

4. Владелец исправляет `blocking`-находки, записывает в журнал, при необходимости гоняет
   сабагента повторно (новый файл с новым ts).
5. Только после этого `status: review` и приглашение внешнему ревьюеру.

Правила:

- сабагент **независим** от автора: не он писал код и не он же выносит финальный вердикт;
- сабагент не имеет права писать в `scope` и не закрывает задачу;
- если инструмент сабагента недоступен, владелец пишет причину в `notes/` и эскалирует
  вопрос координатору; `doctor` помечает задачу как `review-without-subagent` (не блокирует
  merge, но требует явного решения координатора);
- внешний ревьюер первым делом проверяет наличие `reviews/subagent-*` и что `blocking`
  закрыты (см. §5.5).

### 5.4 Handoff

Дописать журнал: сделано/изменено/осталось/риски/следующий шаг; `status: todo`, `owner: null`;
lock удалить; worktree **не** удалять (следующий владелец продолжит); сообщение в inbox.

### 5.5 Внешнее ревью

Ревьюер — другой агент/человек. `collab/tasks/T-0001-<slug>/reviews/<reviewer>.md`:

```markdown
---
task: T-0001
reviewer: agent-b
verdict: changes      # approve | changes
date: 2026-11-27T11:00:00Z
---
- [x] сабагент-ревью есть (`reviews/subagent-*`) и blocking закрыты
- [x] scope соблюдён
- [x] acceptance выполнен
- [x] docs обновлены (включая 15-INTERFACES при изменении контракта)
- [x] тесты зелёные
## Замечания
```

`approve` → merge ветки, `status: done`, `git worktree remove worktrees/T-0001`,
освободить порты; `changes` → `in_progress`, замечания в журнал.

## 6. Сообщения

Inbox `var/collab/inbox/<agent>/<ts>-<from>-<slug>.md`:

```markdown
---
from: agent-b
to: agent-a
ts: 2026-11-27T10:20:00Z
task: T-0001
kind: question   # question | handoff | review-request | decision | fyi
---
Текст + ссылки на файлы репозитория.
```

Адресат читает при старте и каждые N минут, обрабатывает → `archive/`. Секреты/PII запрещены.

## 7. Запись файлов и git

- Атомарная запись (`tmp` → `fsync` → `rename`); append-only журналы — один писатель.
- Каждая задача — своя ветка `task/T-0001` в своём worktree; коммиты `T-0001: <кратко>`,
  маленькие; merge только после `approve`; без force-push общих ветвей.
- Перед `review`: `node --test test/`, проверка секретов, `var/` не в индексе.
- Конфликт за файл между задачами → координатор фиксирует порядок в карточках или создаёт
  задачу-«ворота» с `depends_on`.

## 8. Команды (`scripts/collab.mjs`, Phase 2)

```bash
node scripts/collab.mjs init
node scripts/collab.mjs register --agent agent-a --host vps-1
node scripts/collab.mjs list                       # доска: статусы/владельцы/папки
node scripts/collab.mjs claim T-0001               # lock + worktree + ports
node scripts/collab.mjs heartbeat
node scripts/collab.mjs note T-0001 "…"
node scripts/collab.mjs evidence T-0001 <file>     # положить в папку задачи
node scripts/collab.mjs selfreview T-0001 --report <файл>   # записать отчёт сабагента
node scripts/collab.mjs handoff T-0001 --to agent-b
node scripts/collab.mjs review T-0001 --verdict approve     # требует selfreview
node scripts/collab.mjs inbox
node scripts/collab.mjs doctor                     # stale claim, worktree, порты, рассинхрон
node scripts/collab.mjs cleanup T-0001             # удалить worktree/порты после done
```

Без внешних зависимостей; работает на общем FS и поверх git.

## 9. Ограничения и отказоустойчивость

| Риск | Мера |
|---|---|
| два claim одновременно | `O_EXCL` + повторная проверка |
| брошенная задача | TTL, `doctor`, перехват с журналом |
| частичная запись | temp+rename; `doctor` видит битое |
| расхождение часов | TTL с запасом, UTC, предупреждение `doctor` |
| порты заняты | реестр портов задачи, `doctor` проверяет конфликты |
| «зависшие» worktree | `doctor` предлагает `cleanup`; данные ветки не теряются |
| диск на worktree | `worktrees/` gitignored; `cleanup` после done |
| утечка секретов | запрет в протоколе + pre-commit проверка (Phase 2) |
| внешнее ревью без сабагента | `doctor`: `review-without-subagent`; ревьюер проверяет артефакт |

## 10. Папка задачи: что внутри

| Путь | Кто пишет | Что |
|---|---|---|
| `TASK.md` | координатор/владелец (поля), ревьюер (status) | карточка |
| `journal/<ts>-<agent>.md` | владелец | ход работы, решения, коммиты |
| `evidence/` | владелец | вывод тестов, скриншоты, логи (текстовые) |
| `reviews/<reviewer>.md` | ревьюер | вердикт и замечания |
| `notes/` | любой агент | вопросы/handoff, не влезшие в журнал |

Evidence может быть большим — в git только текстовые файлы ≤1 МБ; скриншоты/архивы —
в `var/collab/artifact-store/` со ссылкой.

## 11. Что будет добавлено позже (TBD)

- адрес VPS и путь к репозиторию/папке координации;
- состав агентов, роли, расписание;
- транспорт (общий FS, git, rsync) и аутентификация;
- runtime-мультиагентность DSH (subagents) — отдельным решением, не через этот протокол.

## 12. Связь с фазами

- **Phase 1:** этот документ + `collab/README.md`.
- **Phase 2:** `scripts/collab.mjs` (init/claim/worktree/ports/selfreview/doctor),
  скелет `collab/`, тесты протокола (включая гейт «нет внешнего ревью без сабагент-ревью»);
  **Docker-скелет** (`docker/`, `deploy/install.sh`, compose) — см. [14-DEPLOY.md](14-DEPLOY.md).
- **Phase 3+:** каждая задача — папка `collab/tasks/T-000N-<slug>/` + worktree; ревью
  обязательно до `done`.
