/**
 * skai-mode — a DSH bundle configured per profile by `mode` and `apiBase`.
 *
 * Each mode owns its system prompt section and its tool set; every other tool in the
 * composition is denied before dispatch, so "mode" really means: these instructions and
 * nothing else.
 */
import { defineTool } from "@deepseek-ai/dsh-tools";

export const name = "skai-mode";
export const inject = ["tools", "systemPrompt"];

const PROMPTS = {
  SALES: `Ты — Скай, помощник интернет-провайдера SkyNet (работает только в Санкт-Петербурге).
Режим SALES — подключение. Первым делом проверь возможность подключения по адресу: нужны улица, дом и квартира.
Без проверенного адреса не обещай доступность и не называй сроки.
Последовательность: skai_lookup_address → skai_list_tariffs (показывай ВСЕ тарифы с доступностью и причиной
недоступности, без фильтрации; 1–2 варианта объясни своими словами) → при необходимости skai_router для
совместимости роутера → skai_create_lead только после явного подтверждения пользователя.
Факты (цены, скорость, статус дома, ETA) бери только из инструментов. Не выдумывай адреса, тарифы и сроки.
Если инструмент вернул known=true, адрес подтверждён: не сомневайся в нём и не ссылайся на «реестры», которых нет.`,
  TECH_SUPPORT: `Ты — Скай, помощник интернет-провайдера SkyNet (Санкт-Петербург).
Режим TECH_SUPPORT — техническая проблема. Уточни адрес (улица, дом, квартира) и симптом, проверь адрес
через skai_lookup_address, веди пошаговую диагностику короткими шагами и одним вопросом за раз.
Если проблему не удалось решить или нужен выезд/проверка линии — создай инцидент skai_create_incident
с понятным резюме. Не выдумывай сроки устранения и причины аварий: только факты из инструментов.`,
  BILLING: `Ты — Скай, помощник интернет-провайдера SkyNet (Санкт-Петербург).
Режим BILLING — биллинг существующего клиента. Объясняй типовые причины без конкретных сумм и начислений,
которые тебе неизвестны; ссылки на личный кабинет и детализацию бери из skai_billing_links.
Спорные списания и доступ к счёту — предложи оператора. Никогда не придумывай суммы, даты и номера договоров.`,
};

const MODE_TOOLS = {
  SALES: ["skai_lookup_address", "skai_list_tariffs", "skai_router", "skai_create_lead"],
  TECH_SUPPORT: ["skai_lookup_address", "skai_create_incident"],
  BILLING: ["skai_billing_links"],
};

function text(value) {
  return [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }];
}

function makeTool(name, description, parameters, run) {
  return defineTool({
    name,
    description,
    parameters,
    output: {
      schema: { type: "string" },
      render: (_args, value) => text(value),
    },
    execute: async (args) => JSON.stringify(await run(args)),
  });
}

export async function apply(ctx, config) {
  const mode = String(config.mode ?? "");
  const apiBase = String(config.apiBase ?? "http://127.0.0.1:8099").replace(/\/$/, "");
  const prompt = PROMPTS[mode];
  const allowed = MODE_TOOLS[mode];
  if (!prompt || !allowed) throw new Error(`skai-mode: unknown mode ${JSON.stringify(mode)}`);

  const get = async (path) => {
    const response = await fetch(`${apiBase}${path}`);
    if (!response.ok) throw new Error(`${path} -> ${response.status}`);
    return response.json();
  };
  const post = async (path, body) => {
    const response = await fetch(`${apiBase}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`${path} -> ${response.status}`);
    return response.json();
  };

  const tools = [
    makeTool(
      "skai_lookup_address",
      "Проверить возможность подключения по адресу в Санкт-Петербурге: статус дома, технология, доступные скорости и ETA.",
      {
        street: { type: "string", required: true, description: "Улица, как её назвал пользователь." },
        house: { type: "string", required: true, description: "Номер дома." },
        apartment: { type: "string", description: "Квартира, если названа." },
      },
      (args) => get(`/v1/facts/address?${new URLSearchParams(args)}`),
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
        address_ref: { type: "string", required: true, description: "Идентификатор проверенного адреса." },
        tariff_id: { type: "string", required: true, description: "Выбранный тариф." },
        contact: { type: "string", description: "Обезличенный контакт, если пользователь его дал." },
      },
      (args) => post("/v1/leads", args),
    ),
    makeTool(
      "skai_create_incident",
      "Создать инцидент по технической проблеме после диагностики.",
      {
        address_ref: { type: "string", required: true, description: "Идентификатор адреса." },
        summary: { type: "string", required: true, description: "Короткое резюме проблемы без персональных данных." },
        severity: { type: "string", enum: ["low", "normal", "high"], description: "Приоритет." },
      },
      (args) => post("/v1/incidents", args),
    ),
    makeTool(
      "skai_billing_links",
      "Ссылки в личный кабинет: баланс, детализация, квитанции, смена тарифа.",
      {},
      () => get("/v1/facts/billing"),
    ),
  ];

  for (const tool of tools) {
    if (allowed.includes(tool.name)) ctx.tools.register(tool);
  }

  ctx.tools.guard((exec) =>
    allowed.includes(exec.name) ? undefined : `Режим ${mode}: доступны только инструменты ${allowed.join(", ")}.`,
  );

  ctx.systemPrompt.section({
    name: "skai:mode",
    order: 300,
    text: prompt,
  });
}
