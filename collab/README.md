# collab/ — доска координации агентов

Короткая версия: [docs/13-AGENT-COLLAB.md](../docs/13-AGENT-COLLAB.md). Полная спецификация —
там же; здесь только практика.

## Что где

| Путь | Что |
|---|---|
| `agents/<agent>.md` | профиль агента (кто, что умеет, чем занят) |
| `tasks/T-000N-<slug>.md` | карточка задачи: status, owner, scope, acceptance |
| `tasks/T-000N/journal-*.md` | append-only журнал работы (владелец задачи) |
| `reviews/T-000N-<agent>.md` | ревью: `approve` / `changes` |
| `decisions/D-000N-*.md` | решения, на которые ссылаются задачи |
| `../var/collab/` | runtime: claims, heartbeat, inbox, archive (gitignored) |

## Минимальный цикл

1. Прочитать `docs/13-AGENT-COLLAB.md` и `docs/REVIEW.md`.
2. `node scripts/collab.mjs register --agent <id> --host <vps>` (Phase 2+).
3. Взять задачу `todo`/`blocked` без зависимостей: `node scripts/collab.mjs claim T-000N`.
4. Работать только в `scope`; журнал — через `note`; heartbeat каждые ≤5 минут.
5. Закончил — acceptance + evidence, `review`; ревьюер другого агента ставит вердикт.
6. `approve` → merge и `done`. Не можешь продолжить — `handoff` с журналом.

## Запрещено

- менять чужие `scope`-файлы без новой задачи/согласования;
- писать в общий файл без claim/append-only;
- секреты и PII в папке координации;
- закрывать задачу без ревью.
