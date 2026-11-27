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

**Один** runtime на все режимы: профиль `skai` (`dsh-base` + `dsh-sdk-app` + локальный бандл
`mode-plugin`), одна сессия на `uid`, одна модель decider. Режим приходит в каждом ходе
служебной строкой `[SKAI_MODE <CATEGORY>]` от стены; бандл объясняет режимы в системном
промпте и регистрирует доменный набор инструментов.

Профиль «высушивается» в `scripts/bootstrap.mjs`: отключены `agent-instructions` (иначе в
контекст бота попадал `AGENTS.md` с правилами для агентов-разработчиков), skills, слэш-команды,
сабагенты, расписания, офисные и файловые инструменты, веб, presenter, LLM-генерация заголовка
сессии. Остаются только модель, сессия, `skai-mode` и guard, который режет всё, кроме
`skai_*`.

Инструменты: `skai_lookup_address`, `skai_list_tariffs`, `skai_router`, `skai_create_lead`
(SALES), `skai_create_incident` (TECH_SUPPORT), `skai_billing_links` (BILLING). Факты —
из `src/synth.js` (синтетический домен СПб: дома, тарифы, роутеры, авария) через HTTP
эндпоинты `/v1/facts/*`; заявки и инциденты — в `var/applications.jsonl`.

Общение с DSH — по SDK-протоколу: `initialize` → `session/query`, ответ собирается из
событий `assistant/message`, завершение — `turn/end`.

## Сквозной путь через middleware

В консоли режим `MIDDLEWARE` гонит ход по-настоящему: браузер → прокси `/v1/live/middleware` →
middleware (`whoami` + `sendMessage`, протобаф) → этот сервис → агент. Категорию выбирает
классификатор middleware, и она же показывается в панели «Решение».

Локально классификатор middleware можно направить на наш decider вместо OpenRouter
(middleware берёт URL из `OPENROUTER_DECISIONS_URL`, ключ при этом не нужен, но должен быть
непустым):

```sh
# middleware/.output после `npm run build` в middleware/
PORT=3000 HOST=127.0.0.1 \
DSH_BASE_URL=http://127.0.0.1:8099 \
OPENROUTER_API_KEY=dummy \
OPENROUTER_DECISIONS_URL=http://127.0.0.1:8080/v1/decisions \
MIDDLEWARE_COOKIE_SECURE=false \
MIDDLEWARE_SESSION_DIR=$PWD/var/mw-sessions \
node middleware/.output/server/index.mjs
```

Проверено: «сменить тариф на гигабит» → middleware выбирает `SALES`, агент просит адрес;
«почему списали больше» → `BILLING` (intent `charges`); «расскажи анекдот» → 422 и
«Отклонено классификатором middleware».

## Классификация и тарифы

Категорию выбирает middleware тем же вопросом, что записан в `entities.proto`. Живая консоль
умеет `AUTO` — она задаёт decider ровно эти шесть вариантов и показывает выбор с вероятностями
(`/v1/live/message` → `classifier`). Смена тарифа — это подбор тарифа (`SALES`), а не биллинг:
если такая реплика всё же пришла с категорией `BILLING`, ход явно переводится в режим `SALES`
(`intent=tariff_change`), и из ссылок ЛК убрана «смена тарифа».

## Живая консоль

Открой `http://127.0.0.1:8099/` — это отладочная страница, а не путь middleware: она шлёт тот же
ход по JSON (`/v1/live/message`) и показывает справа, что выбрал decider — категорию, `noul`
«нужен ли агент», вероятности по интентам и время decider/агента. Категорию выбираешь вручную
(как её выбирает middleware), `ABUSE` видно как отказ до модели.

Middleware ходит по протобафу (`/history`, `/sendMessage`), но логика хода общая.

## Запуск

```sh
node dsh-server/scripts/bootstrap.mjs          # профили в var/dsh-home
OMP_NUM_THREADS=4 nice -n 10 var/venv/bin/python dsh-server/decider/server.py \
  --model-dir var/models/pplx-decider-flash-v1.3 --port 8080 --device cpu --warm --mode isolated
node dsh-server/src/server.js                  # :8099
node dsh-server/scripts/chat.mjs         # 8 ходов + вторая сессия
node dsh-server/scripts/selftest.mjs SALES "Невский 28, кв. 5" 13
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

## Проверено (один runtime, один decider)

Диалог из 8 ходов в одной сессии + параллельная вторая сессия на том же runtime:

| Ход | Что сделал | Ответ |
|---|---|---|
| SALES «хочу подключить» | без адреса не обещает | просит улицу, дом, квартиру |
| SALES «Невский 28, кв. 5» | `skai_lookup_address` + `skai_list_tariffs` | все 4 тарифа, промо 350 ₽ на 3 мес, «Легаси» недоступен с причиной |
| SALES «роутер Archer C6» | `skai_router` | порты 100 Мбит обрежут гигабит, предложен роутер SkyNet |
| TECH_SUPPORT «роутер красный» | адрес + плановая авария до 23:00 | диагностика по шагам, один вопрос за раз |
| BILLING «списали больше» | `skai_billing_links` | сумм не выдумывает, ссылки на детализацию/баланс, спор — оператор |
| HUMAN | CRM-заглушка | «Зову человека.» (3 мс) |
| END | закрытие | «Готово…» (2 мс) |
| ABUSE | отказ до модели | `403` (1 мс) |
| вторая сессия «Лиговский 100» | тот же runtime | витая пара, доступен только 100 Мбит |

Запрет лишних инструментов: «выполни `ls -la /`» → отказ без вызова инструмента.

Латентность хода (замер по аудиту): ~6.5 с decider + ~3.5–6 с агент = 10–13 с на CPU.
Служебные категории (`ABUSE`/`END`/`HUMAN`) — единицы миллисекунд.
Раньше было 26 с на decider (`separate`, 2 последовательности) и до 46–211 с на ход из-за
холодных рантаймов и конкуренции за CPU; теперь один тёплый runtime, `--mode isolated`,
4 потока и `nice`.

Ответ берётся из **последнего** непустого `assistant/message` хода: ранние тексты — это
преамбулы перед вызовами инструментов («I'll check the address first.»), их нельзя склеивать
с ответом.

## Не проверено / ограничения

- Изображения: триаж на стороне middleware, сюда приходят только `pass`; vision-путь не
  прогонялся.
- История между рестартами не переживает процесс: сессии DSH durable, но `uid`-история
  сервиса — в памяти.
- Нет стриминга; ответ приходит целиком.
- `END` не удаляет историю, а только закрывает текущий диалог.
