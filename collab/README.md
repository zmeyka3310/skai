# collab/ — доска координации агентов

Короткая версия: [docs/13-AGENT-COLLAB.md](../docs/13-AGENT-COLLAB.md). Здесь — только практика.

## Правило №1

**Одна задача = одна папка.** Всё по задаче лежит в `tasks/T-000N-<slug>/`:
`TASK.md`, `journal/`, `evidence/`, `reviews/`, `notes/`. Рабочее дерево — отдельная папка
`worktrees/T-000N/` (git worktree на ветке `task/T-000N`), на VPS может быть вынесено
в `$SKAI_TASKS_DIR`.

## Что где

| Путь | Что |
|---|---|
| `agents/<agent>.md` | профиль агента (кто, что умеет, чем занят) |
| `tasks/T-000N-<slug>/TASK.md` | карточка: status, owner, scope, acceptance, branch, worktree |
| `tasks/T-000N-<slug>/journal/` | append-only журнал работы (владелец задачи) |
| `tasks/T-000N-<slug>/evidence/` | текстовые доказательства (тесты/логи ≤1 МБ) |
| `tasks/T-000N-<slug>/reviews/` | вердикты: сначала `subagent-*.md`, затем внешние `approve`/`changes` |
| `tasks/T-000N-<slug>/notes/` | вопросы/handoff |
| `decisions/D-000N-*.md` | решения, на которые ссылаются задачи |
| `../worktrees/T-000N/` | рабочее дерево задачи (gitignored) |
| `../var/collab/` | runtime: claims, heartbeat, ports, inbox, archive (gitignored) |

## Минимальный цикл

1. Прочитать `docs/13-AGENT-COLLAB.md` и `docs/REVIEW.md`.
2. `node scripts/collab.mjs register --agent <id> --host <vps>` (Phase 2+).
3. Взять задачу `todo`/`blocked` без открытых зависимостей:
   `node scripts/collab.mjs claim T-000N` → lock + worktree + порты.
4. Работать только в `scope` и только в своей папке задачи; журнал — через `note`;
   heartbeat каждые ≤5 минут.
5. Закончил — acceptance + evidence, затем **сабагент-ревью** в свежем контексте
   (`reviews/subagent-<agent>-<ts>.md`), блокирующие находки — исправить. Только после этого
   статус `review` (внешнее ревью).
6. Внешний ревьюер проверяет наличие сабагент-ревью и что blocking закрыты; `approve` →
   merge, `done`, `cleanup T-000N` (worktree/порты). Не можешь продолжить — `handoff`
   с журналом (worktree сохраняется).

## Запрещено

- менять чужие `scope`-файлы без новой задачи/согласования;
- работать в общем клоне вместо своего worktree (кроме режима `--no-worktree`);
- писать в общий файл без claim/append-only;
- секреты и PII в папке координации;
- закрывать задачу без ревью.
