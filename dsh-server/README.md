# dsh-server — сторона DeepSeek Harness

Сервис, который middleware вызывает по контракту из [`entities.proto`](../entities.proto):

| Запрос | Ответ |
|---|---|
| `GET /history?uid=<decimal>` | `DshHistory` (`application/x-protobuf`), история oldest-first |
| `POST /sendMessage` (`DshMessage`) | `IngressMessage` (`application/x-protobuf`) — реплика бота |

Middleware релеит ответ клиенту как есть (см. `middleware/README.md`). Авторизация: если задан
`DSH_API_TOKEN`, оба маршрута требуют `Authorization: Bearer …`.

## Режимы

Категория `DshCategory` — это режим. Решение принимает middleware; здесь оно применяется,
и ABUSE до модели не доходит ни при каких условиях.

| Категория | Поведение |
|---|---|
| `ABUSE` | `403`, сообщение не попадает ни в историю, ни в модель |
| `END` | диалог закрывается заготовленной репликой |
| `HUMAN` | запись в CRM-заглушку (`var/crm.jsonl`) + «Зову человека.» |
| `TECH_SUPPORT` | раунд decider → заготовка или агент поддержки (инциденты) |
| `BILLING` | раунд decider → ссылки в ЛК или агент биллинга |
| `SALES` | раунд decider → уточнение адреса или агент продаж: проверка адреса, все тарифы, роутер, заявка |

Раунд decider — локальный `pplx-decider-flash-v1.3` (Decisions API,
`POST /v1/decisions`): типизированные вопросы «нужен ли агент» (`noul`, порог
`AGENT_THRESHOLD`, по умолчанию 0.5) и «что хочет пользователь» (`choice`). Если заготовки
хватает — модель не вызывается. Если decider недоступен, сервис не падает: ход уходит агенту,
признак деградации пишется в аудит.

## Агент и инструменты

Профили `skai-sales`, `skai-tech`, `skai-billing` собираются из `dsh-base` + `dsh-sdk-app` +
локального бандла `mode-plugin`. Бандл на каждый профиль задаёт **свой системный промпт** и
**свой набор инструментов** и монотонным guard'ом запрещает всё остальное.

Инструменты: `skai_lookup_address`, `skai_list_tariffs`, `skai_router`, `skai_create_lead`
(SALES), `skai_create_incident` (TECH_SUPPORT), `skai_billing_links` (BILLING). Факты —
из `src/synth.js` (синтетический домен СПб: дома, тарифы, роутеры, авария) через HTTP
эндпоинты `/v1/facts/*`; заявки и инциденты — в `var/applications.jsonl`.

Общение с DSH — по SDK-протоколу: `initialize` → `session/query`, ответ собирается из
событий `assistant/message`, завершение — `turn/end`.

## Запуск

```sh
node dsh-server/scripts/bootstrap.mjs          # профили в var/dsh-home
var/venv/bin/python dsh-server/decider/server.py \
  --model-dir var/models/pplx-decider-flash-v1.3 --port 8080 --device cpu --warm
node dsh-server/src/server.js                  # :8099
node dsh-server/scripts/selftest.mjs SALES "Хочу подключить, Невский 28, кв. 5" 13
```

`var/` в `.gitignore`: веса, venv, история, CRM, аудит и ключи не коммитятся.
Модель скачивается `huggingface_hub` в `var/models` и локально не публикуется.

## Ресурсы (важно)

`pplx-decider-flash-v1.3` — 4B-модель; на этой машине без GPU один раунд decider занимает
~25–30 с и грузит CPU. Не держите параллельно другие тяжёлые процессы (загрузка моделей,
несколько агентских рантаймов). Запускайте decider с ограничением потоков:

```sh
OMP_NUM_THREADS=4 MKL_NUM_THREADS=4 nice -n 10 var/venv/bin/python dsh-server/decider/server.py …
```

Сервис прогревает по одному агенту на режим при старте; это три процесса `dsh`, они почти
не грузят CPU, пока не идёт ход.

## Проверено

- `ABUSE` → 403, в историю не пишется; `END` и `HUMAN` → заготовленные ответы; история
  отдаётся в `DshHistory` и читается клиентом как `IngressHistory`.
- SALES: агент вызывает `skai_lookup_address`/`skai_list_tariffs` и отвечает по тарифам
  (46 с; большая часть — decider на CPU).
- BILLING: ссылки в ЛК.

## Не проверено / ограничения

- Изображения: триаж на стороне middleware, сюда приходят только `pass`; vision-путь не
  прогонялся.
- История и сессии живут в памяти процесса; рестарт их теряет (middleware переживает).
- Нет стриминга; ответ приходит целиком.
- `END` не удаляет историю, а только закрывает текущий диалог.
