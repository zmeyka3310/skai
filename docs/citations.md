# Источники

Внешние материалы, использованные при проектировании. Проверено на момент Phase 1
(2026-11-27); при реализации сверяться с актуальными версиями.

## Классификатор: Jev / SystemOne

| Источник | Что взято |
|---|---|
| [Jev API decision endpoint](https://jev.pro/api/jev-api-decision-endpoint/) | `POST https://api.typesafe.ai/v1/systemone`, поля `state/model/questions`, типы вопросов, коды ошибок, ограничения (choice ≤255, score 2–10, без картинок) |
| [Jev API OpenAPI-like response shape](https://jev.pro/api/jev-api-openapi-shape/) | формы ответов `noul {noul}`, `choice {choice, probabilities, confidence}`, `score {score, legend, probabilities, confidence}`, `usage`, `model` |
| [Jev API request schema](https://jev.pro/api/jev-api-request-schema/) | детали запроса (использовалось косвенно) |
| [Официальная документация TypeSafe](https://docs.typesafe.ai/api) | первоисточник контракта |

> Jev — hosted-сервис TypeSafe; условия использования и биллинг — их. Пороги/калибровка
> в проекте собственные, доверять «confidence» как абсолютной величине нельзя
> (см. оговорки про калибровку в источниках).

## Локальная модель: jev-style

| Источник | Что взято |
|---|---|
| [jev-style на PyPI](https://pypi.org/project/jev-style/) | версия `0.6.3`, `pip install "jev-style[torch]"`, `jev-style serve`, `--fake`, `--release 0.8b|2b`, `--model-dir` (офлайн), `jev-style download`, systemone-совместимый API `POST /v1/systemone`, image-поддержка 2B v4 PyTorch (`assets`), `jev-style eval`, Apache-2.0 |
| [jev-style на GitHub](https://github.com/lawrence3699/jev-style) | устройство сервера/клиента, бэкенды (MLX/torch/GGUF), ограничения (MLX/GGUF — текст), каскады, примеры, лицензия |
| [Jev-Style-0.8B-Decision-v3](https://huggingface.co/chaoliangUNSW/Jev-Style-0.8B-Decision-v3) | веса по умолчанию, размеры/квантования, языки |
| [Jev-Style-2B-Decision-v4](https://huggingface.co/chaoliangUNSW/Jev-Style-2B-Decision-v4) | image-capable модель для триажа фото, размеры (≈4.43 ГБ torch), контекст 32k |

> Jev-Style — независимый проект, не связан с TypeSafe; веса — Apache-2.0 fine-tune
> Qwen3.5. Атрибуция и NOTICE — в `classifier/README.md` (Phase 3).

## DeepSeek Harness (локальная установка, `0.2.2-rc.5`)

| Путь/пакет | Что взято |
|---|---|
| `@deepseek-ai/dsh-sdk-jsonrpc-server` README/src | методы `initialize/session/prompt|query/resume/wait/working-directory/shutdown`, нотификации `session.event/status/query.completed/approval|user-question`, поведение resume/approval, stdout-only |
| `@deepseek-ai/dsh-sdk-protocol` README | wire-контракт JSON-RPC, формы payload'ов, `session.query.completed.finalResponse`, image-блоки |
| `@deepseek-ai/dsh-sdk-app` / `dsh-base` `cordis.patch.yml` | состав профиля, id рядов, что отключается/включается, персона/системный промпт |
| `@deepseek-ai/dsh-tools` `contracts.ts`/`schema.ts`/`events.ts` README | `ToolDefinition`, `defineTool`, `ParameterSchemaSpec`, `tools/pre-execute` → `PreToolDecision`, `exec.agent.sessionId`, `tools/guard` |
| `@deepseek-ai/dsh-mcp-client` README | альтернатива (MCP stdio/streamable-http), отсутствие per-session контекста — почему выбран плагин (ADR-0003) |
| `@deepseek-ai/dsh-skill-filesystem`, `dsh-system-prompt`, `dsh-persona` README | roots/skills, `customSkillDirs`, `personaPrefix`, `includeHarnessIdentity` |
| `@deepseek-ai/dsh-app-boot` `profile-boot.ts`/`profile.ts` | устройство профиля, `initProfile`, резолвинг профиль-локальных пакетов (симлинк в `node_modules`), `--from-default-profile`, сборка патчей |
| `apps/cli` (`dsh --help`, `PROFILE_TEMPLATES`) | команды, профили `sdk/sdk-minimal/web/headless/acp` |
| [torch на PyPI](https://pypi.org/pypi/torch/json) | наличие cp314-колёс (важно для Python 3.14.8 на демо-хосте) |

## Прочее

| Источник | Что взято |
|---|---|
| [Node.js type stripping](https://nodejs.org/api/typescript.html) | запуск `.ts` без сборки (Node 24), ограничения (без `enum`/`namespace`, явные `.ts` в импортах) |
| [Hugging Face](https://huggingface.co) | загрузка весов jev-style (через `huggingface-hub` в составе пакета) |
| [PyPI](https://pypi.org) | установка `jev-style` и зависимостей |

## Демо-данные

Все адреса, телефоны, цены, модели роутеров, аварии и тикеты в репозитории — **вымышленные**,
структурно повторяющие кейс. Домен сайта — `skynet.example`. Перед реальным использованием
данные заменяются адаптером SkyNet и проверяются компанией.
