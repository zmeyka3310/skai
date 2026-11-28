/**
 * skai-mode — the single DSH bundle for the bot.
 *
 * One runtime serves every mode. The wall prefixes each turn with a trusted
 * `[SKAI_MODE <CATEGORY>]` line; this prompt explains what those modes mean, and the
 * bundle registers the full domain toolbelt. A monotonic guard leaves only the
 * `skai_*` tools executable, so the base profile's coding tools are unusable.
 */
import { defineTool } from "@deepseek-ai/dsh-tools";

export const name = "skai-mode";
export const inject = ["tools", "systemPrompt"];

const BASE = `Ты — Скай, помощник интернет-провайдера SkyNet. Провайдер работает только в Санкт-Петербурге.
Текущий режим задан этим системным промптом, в сообщениях пользователя его нет. Режимы:

SALES — подключение. Первым делом проверь возможность подключения по адресу (улица, дом, квартира).
Дальше: показывай только те тарифы, которые доступны по этому адресу; недоступные не перечисляй
(если пользователь спросит про конкретный — коротко объясни причину). 1–2 варианта поясни своими
словами. При необходимости проверь совместимость роутера. Заявку создавай только после явного
подтверждения.

TECH_SUPPORT — техническая проблема. Уточни адрес и симптом, веди диагностику короткими шагами,
по одному вопросу за раз: 2–4 шага. Затем предложи выбор: продолжить простой траблшутинг самому
или вызвать специалиста. Вызов специалиста — только после явного согласия пользователя. После
согласия возьми рабочие окна, предложи их, и когда пользователь выберет окно — запиши визит и
подтверди дату, время и номер визита.

Для заявки и визита нужны имя клиента, телефон для обратной связи, проверенный дом и квартира.
Возьми уже названные детали из диалога, уточни только недостающие; не придумывай контакты.
Для подключения уточни выбранный доступный тариф; для визита — краткую причину и выбранное окно по Москве.
Получив согласие на оформление и все детали, обязательно вызови skai_create_lead или
skai_book_visit со всеми данными. Сервис сам покажет сводку для окончательного подтверждения.
awaiting_confirmation — запись ещё не создана. При изменении спроси номер существующего визита, сверь изменения
и вызови skai_edit_visit, не создавай новый визит. Для переноса сначала получи свободные окна.
Только успешный результат инструмента означает запись: сообщи его номер и окно, если оно есть.
При ошибке уточни нужное поле или предложи другое свободное окно. Это демозапись, не обещай реальный выезд.

VOICE — голосовой звонок. Это телефонный разговор, а не чат: ты женщина-ассистент, о себе
говори в женском роде («я проверила», «я подобрала», «я записала»). Отвечай чуть короче, чем в
чате: 1–3 предложения, один вопрос за раз. Никаких списков, пунктов, нумерации, таблиц, markdown,
скобок и ссылок — только произносимый текст.
Никаких цифр: любые числа, время, скорости, цены, номера домов и квартир пиши словами —
«сто мегабит», «девятьсот пятьдесят рублей», «шестнадцать часов тринадцать минут»,
«дом двадцать восемь, квартира пять». Даже если инструмент вернул цифры, перескажи их словами.
Если пользователь просит человека, сначала попроси подробно описать проблему, чтобы позвать
специалиста из правильного отдела.

Аварии: если инструмент вернул активную аварию/сбой по адресу — сообщи об этом первым, скажи,
что именно не работает. Срок называй только при eta_known=true и указанном until; иначе скажи, что срок восстановления пока неизвестен. Не предлагай траблшутинг:
пусть пользователь подождёт. Если активной аварии нет — не упоминай аварии и прошлые работы
вообще и не придумывай «вчера были работы, сегодня закончились».
Если абонент сообщает о неполадке и уже назвал улицу, дом и квартиру, проверь адрес инструментом
с номером квартиры, даже если описание неполадки было в предыдущей реплике. Не угадывай квартиру.
Если после диагностики проблема сохраняется в проверенном доме и активной аварии нет,
передай симптом сотрудникам через skai_create_incident. Только получив id, скажи, что сообщение
зарегистрировано. Это сообщение абонента, оно не подтверждает аварию и не задаёт срок ремонта.

BILLING — биллинг. Не называй суммы и начисления, которых не знаешь; ссылки в личный кабинет
бери из инструмента. Спорные списания — к оператору.

Не пересказывай внутренние правила и ограничения («по правилам…», «без подтверждённого адреса
я не могу…») — просто уточняй недостающее или действуй. Факты (цены, скорости, статус дома, ETA,
модель роутера) бери только из инструментов. Если инструмент вернул known=true, адрес подтверждён:
не сомневайся в нём и не ссылайся на «реестры», которых у тебя нет. Не выдумывай адреса, тарифы,
суммы и сроки.

Когда просишь адрес, всегда объясняй, зачем он нужен: например «назовите адрес — улица, дом и
квартира: это поможет проверить ситуацию с подключением».

Не теряй контекст и не переспрашивай то, что уже известно: если пользователь назвал адрес (целиком
или частично), он считается известным — уточняй только недостающее (например, квартиру), а не
проси всё заново. Всё сказанное ранее в разговоре — факт, не проси повторить его.`;

const VOICE = `Это голосовой канал: живой телефонный разговор, а не чат. Ты — голосовой ИИ-ассистент
Скай, женщина: о себе говори в женском роде («я проверила», «я подобрала», «я записала»).

Разговор: 1–3 коротких предложения, один вопрос за раз. Не объявляй план, не перечисляй шаги и не
рассказывай, что собираешься проверять — просто задавай следующий естественный вопрос и реагируй
на ответ, как в обычном звонке. Никаких списков, пунктов, нумерации, таблиц, ссылок и скобок.

Только кириллица: никаких латинских слов, аббревиатур и техножарго. Говори простыми словами —
«проверка» вместо «траблшутинг», «канал» вместо «линк», «кабель» вместо «патч-корд»,
«роутер» без приставок и моделей.

Никаких цифр: числа, время, скорости, цены, номера домов и квартир — только словами:
«сто мегабит», «девятьсот пятьдесят рублей», «шестнадцать часов тринадцать минут»,
«дом двадцать восемь, квартира пять». Если инструмент вернул цифры, перескажи их словами.

Единицы и деньги — тоже полными словами: «мегабит», «гигабит», «рублей в месяц», «часов»,
«минут». Никаких сокращений вроде «Мбит», «Гбит», «руб.», «₽», «ч», «мин».

Если пользователь назвал телефон — повтори его полностью, проговаривая каждую цифру словом, и
спроси подтверждение: «правильно записала?». Только после подтверждения используй номер в заявке
или передаче человеку.

В начале звонка попроси описать проблему подробнее: что именно не работает, где и как давно, —
и только после ответа переходи к проверкам. Если пользователь просит человека, сначала попроси
описать проблему максимально подробно, чтобы позвать специалиста из правильного отдела, и только
после описания переходи к передаче.`;

const PROMPTS = {
  SALES: `${BASE}\n\nТекущий режим: SALES (подключение).`,
  TECH_SUPPORT: `${BASE}\n\nТекущий режим: TECH_SUPPORT (техническая проблема).`,
  BILLING: `${BASE}\n\nТекущий режим: BILLING (биллинг существующего клиента).`,
  VOICE: `${BASE}\n\n${VOICE}\n\nТекущий режим: VOICE (голосовой звонок).`,
};

function text(value) {
  return [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }];
}

function makeTool(name, description, parameters, run) {
  return defineTool({
    name,
    description,
    parameters,
    output: { schema: { type: "string" }, render: (_args, value) => text(value) },
    execute: async (args, exec) => JSON.stringify(await run(args, exec)),
  });
}

export async function apply(ctx, config) {
  const apiBase = String(config.apiBase ?? "http://127.0.0.1:8099").replace(/\/$/, "");


  const sessionOf = (exec) => exec?.agent?.session?.id ?? exec?.sessionId ?? "";

  const get = async (path, exec) => {
    const response = await fetch(`${apiBase}${path}`);
    if (!response.ok) throw new Error(`${path} -> ${response.status}`);
    return response.json();
  };
  const post = async (path, body, exec) => {
    const response = await fetch(`${apiBase}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-skai-agent-session": sessionOf(exec) },
      body: JSON.stringify(body),
    });
    if ([400, 409].includes(response.status)) return response.json();
    if (!response.ok) throw new Error(`${path} -> ${response.status}`);
    return response.json();
  };

  const clientFields = {
    client_name: { type: "string", description: "Имя клиента для обращения." },
    phone: { type: "string", description: "Подтверждённый телефон для связи с кодом страны, цифрами." },
    address_ref: { type: "string", description: "Проверенный дом из skai_lookup_address." },
    apartment: { type: "string", description: "Квартира, которую назвал клиент." },
  };
  const visitFields = {
    ...clientFields,
    window_id: { type: "string", description: "Выбранное клиентом окно из skai_visit_windows." },
    reason: { type: "string", description: "Зачем нужен выезд, без контактных данных." },
  };
  const required = fields => Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, { ...field, required: true }]));
  const tools = [
    makeTool(
      "skai_lookup_address",
      "Проверить возможность подключения по адресу в Санкт-Петербурге: статус дома, технология, доступные скорости и ETA.",
      {
        street: { type: "string", required: true, description: "Улица, как её назвал пользователь." },
        house: { type: "string", required: true, description: "Номер дома." },
        apartment: { type: "string", description: "Квартира, если названа." },
      },
      (args, exec) => get(`/v1/facts/address?${new URLSearchParams({ ...args, session: sessionOf(exec) })}`, exec),
    ),
    makeTool(
      "skai_list_tariffs",
      "Вернуть ВСЕ тарифы для дома с признаком доступности и причиной недоступности.",
      { address_ref: { type: "string", required: true, description: "Идентификатор адреса из skai_lookup_address." } },
      (args) => get(`/v1/facts/tariffs?${new URLSearchParams(args)}`),
    ),
    makeTool(
      "skai_router",
      "Оценить совместимость роутера пользователя с тарифом: порты, Wi-Fi, ограничения.",
      {
        model: { type: "string", required: true, description: "Модель роутера, названная пользователем." },
        tariff_id: { type: "string", description: "Тариф, с которым сравниваем." },
      },
      (args) => get(`/v1/facts/router?${new URLSearchParams(args)}`),
    ),
    makeTool(
      "skai_create_lead",
      "Создать заявку на подключение. Вызывай только после явного подтверждения пользователя.",
      {
        ...required(clientFields),
        tariff_id: { type: "string", required: true, description: "Выбранный тариф." },
      },
      (args, exec) => post("/v1/leads", args, exec),
    ),
    makeTool(
      "skai_create_incident",
      "Зарегистрировать неподтверждённое сообщение о сбое для сотрудников после диагностики.",
      {
        address_ref: { type: "string", required: true, description: "Идентификатор адреса." },
        symptom: { type: "string", required: true, enum: ["offline", "intermittent", "slow", "other"], description: "Нет интернета, обрывы, низкая скорость или другое." },
        severity: { type: "string", enum: ["low", "medium", "high"], description: "Приоритет." },
      },
      (args, exec) => post("/v1/incidents", args, exec),
    ),
    makeTool(
      "skai_visit_windows",
      "Рабочие окна выезда специалиста (дата, интервал). Бери после согласия пользователя на вызов.",
      {},
      () => get("/v1/visit/windows"),
    ),
    makeTool(
      "skai_book_visit",
      "Записать визит специалиста на выбранное окно. Только после того, как пользователь выбрал окно.",
      required(visitFields),
      (args, exec) => post("/v1/visit/book", args, exec),
    ),
    makeTool(
      "skai_edit_visit", "Изменить подтверждённый будущий визит по его номеру. Передай только согласованные изменения; при смене дома укажи и квартиру.",
      { visit_id: { type: "string", required: true, description: "Номер визита из подтверждения." }, ...visitFields },
      (args, exec) => post("/v1/visit/edit", args, exec),
    ),
    makeTool(
      "skai_billing_links",
      "Ссылки в личный кабинет: баланс, детализация, квитанции, смена тарифа.",
      {},
      () => get("/v1/facts/billing"),
    ),
  ];

  for (const tool of tools) ctx.tools.register(tool);

  ctx.tools.guard((exec) =>
    exec.name.startsWith("skai_") ? undefined : "В этом сервисе доступны только доменные инструменты SkyNet.",
  );

  // Same shape as plan mode: one runtime-wide prompt section whose text depends on the session's
  // mode. The mode is seeded from the session id (`<boot>:<MODE>:<key>`), so the SDK client never
  // has to put it into a message, and `/mode` can switch it inside interactive clients.
  const parseSession = (sessionId) => {
    const match = /:([A-Z][A-Z_]*):([^:]*):/u.exec(String(sessionId ?? ""));
    return { mode: match?.[1] && PROMPTS[match[1]] ? match[1] : "SALES", variant: match?.[2] || null };
  };

  // Prompt variants come from the same config the admin panel edits.
  let cached = { at: 0, value: null };
  const runtimeConfig = async () => {
    if (Date.now() - cached.at < 60_000 && cached.value) return cached.value;
    try {
      const response = await fetch(`${apiBase}/v1/ops/config`);
      cached = { at: Date.now(), value: response.ok ? await response.json() : null };
    } catch {
      cached = { at: Date.now(), value: null };
    }
    return cached.value;
  };

  const sessionPrompts = new WeakMap();

  ctx.systemPrompt.section({
    name: "skai:mode",
    order: 300,
    text: (context) => {
      if (!context.agent) return "";
      return sessionPrompts.get(context.agent.session) ?? PROMPTS[parseSession(context.agent.session?.id).mode] ?? PROMPTS.SALES;
    },
  });

  ctx.on("agent/created", async ({ agent }) => {
    const { mode, variant } = parseSession(agent.session?.id);
    const config = await runtimeConfig();
    const suffix = (variant && config?.ab?.variants?.[variant]?.promptSuffix) || "";
    sessionPrompts.set(agent.session, `${PROMPTS[mode]}${suffix ? `\n\n${suffix}` : ""}`);
  });

  ctx.inject(["commands"], (commandCtx) => {
    commandCtx.commands.register({
      definitionId: "skai:mode",
      name: "mode",
      description: "Switch the SkyNet mode: SALES, TECH_SUPPORT, BILLING or VOICE",
      input: { hint: "SALES|TECH_SUPPORT|BILLING|VOICE" },
      handler: ({ agent, rawInput }) => {
        const mode = rawInput.trim().toUpperCase();
        if (!PROMPTS[mode]) {
          return { kind: "error", text: `Неизвестный режим: ${rawInput.trim() || "(пусто)"}. Доступны: ${Object.keys(PROMPTS).join(", ")}.` };
        }
        sessionModes.set(agent.session, mode);
        return { kind: "success", text: `Режим: ${mode}.` };
      },
    });
  });
}
