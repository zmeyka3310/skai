/** Typed decisions through a local or hosted Decisions API. */

const LOCAL_BASE_URL = "http://127.0.0.1:8080";
const OPENROUTER_ORIGIN = "https://openrouter.ai";
const OPENROUTER_MODEL = "perplexity/pplx-decider-flash-v1.3:free";

const INTENTS = {
  SALES: {
    address_check: "Пользователь хочет проверить возможность подключения по адресу",
    tariffs: "Вопрос о тарифах, скорости или цене",
    router: "Вопрос о роутере и совместимости оборудования",
    lead: "Готов оформить заявку на подключение",
    smalltalk: "Приветствие, благодарность, короткая реплика без запроса",
    other: "Иное доменное обращение",
  },
  TECH_SUPPORT: {
    incident: "Сообщение о поломке или аварии, нужен инцидент",
    status: "Проверка статуса работ или аварии",
    troubleshooting: "Нужна пошаговая диагностика",
    smalltalk: "Приветствие, благодарность, короткая реплика без запроса",
    other: "Иное техническое обращение",
  },
  BILLING: {
    lk_link: "Нужны ссылки в личный кабинет: баланс, детализация, квитанции",
    charges: "Спор о списаниях или начислениях",
    payment: "Платёж не зачислен",
    tariff_change: "Пользователь хочет сменить тариф или подключить другой — это подбор тарифа",
    smalltalk: "Приветствие, благодарность, короткая реплика без запроса",
    other: "Иное биллинговое обращение",
  },
};

export function questionsFor(mode) {
  return {
    needs_agent: {
      type: "noul",
      instructions:
        "Требуется ли полноценный агент (проверка данных, инструменты, заявка, разбор проблемы), " +
        "или достаточно короткого заготовленного ответа или уточнения адреса?",
      criteria: { true: "Нужен агент с инструментами", false: "Достаточно заготовленного ответа" },
    },
    intent: {
      type: "choice",
      instructions: "Что пользователь хочет сделать в этом сообщении?",
      criteria: INTENTS[mode] ?? { other: "Иное" },
    },
  };
}

/** The same six-way question the middleware asks (entities.proto DshCategory). */
export const CATEGORY_RULES = {
  ABUSE: "Off-topic message guaranteed not related to internet provider support",
  END: "Only if the user is obviously done talking",
  TECH_SUPPORT: "Internet provider tech-support",
  BILLING: "Billing specific for an existing customer",
  SALES: "Looking to connect or exploring prices/services",
  HUMAN: "User wants to talk to a human",
};

export class Decider {
  constructor({ url = process.env.DECIDER_URL || LOCAL_BASE_URL, timeoutMs = Number(process.env.DECIDER_TIMEOUT_MS ?? 30000) } = {}) {
    const endpoint = url.replace(/\/+$/, "");
    const parsed = URL.canParse(endpoint) ? new URL(endpoint) : undefined;
    this.openRouter = parsed?.origin === OPENROUTER_ORIGIN;
    const fullEndpoint = this.openRouter || /\/decisions\/?$/u.test(parsed?.pathname ?? endpoint);
    this.url = this.openRouter && parsed.pathname === "/"
      ? `${OPENROUTER_ORIGIN}/api/alpha/decisions`
      : fullEndpoint ? endpoint : `${endpoint}/v1/decisions`;
    this.healthUrl = process.env.DECIDER_HEALTH_URL || (!fullEndpoint ? `${endpoint}/health` : undefined);
    this.apiKey = process.env.DECIDER_API_KEY || (this.openRouter ? process.env.OPENROUTER_API_KEY : undefined);
    this.model = process.env.DECIDER_MODEL || (this.openRouter ? OPENROUTER_MODEL : undefined);
    this.timeoutMs = timeoutMs;
  }

  async health() {
    if (!this.healthUrl) return { status: "unchecked" };
    try {
      const response = await fetch(this.healthUrl, { signal: AbortSignal.timeout(2000) });
      return response.ok ? await response.json() : { status: "down" };
    } catch {
      return { status: "down" };
    }
  }

  async decide(request) {
    if (this.openRouter && !this.apiKey) {
      throw new Error("OpenRouter decider needs DECIDER_API_KEY or OPENROUTER_API_KEY");
    }
    const headers = { "content-type": "application/json" };
    if (this.apiKey) headers.authorization = `Bearer ${this.apiKey}`;
    const response = await fetch(this.url, {
      method: "POST",
      headers,
      body: JSON.stringify(this.model ? { ...request, model: this.model } : request),
      redirect: "error",
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) throw new Error(`decider HTTP ${response.status}`);
    return response.json();
  }

  /** Category decision with the proto's six options, exactly like the middleware asks it. */
  async classify(text) {
    const decision = await this.decide({
      state: text,
      questions: {
        category: {
          type: "choice",
          instructions: "Classify the last message in an internet provider support chat",
          criteria: CATEGORY_RULES,
        },
      },
    });
    const answer = decision.answers?.category ?? {};
    return {
      category: answer.choice ?? "TECH_SUPPORT",
      confidence: Number(answer.confidence ?? 0),
      probabilities: answer.probabilities ?? null,
      usage: decision.usage ?? null,
    };
  }

  /** One routing round: should this turn go to an agent, and what is it about? */
  async route(mode, text) {
    const decision = await this.decide({ state: text, questions: questionsFor(mode) });
    const answers = decision.answers ?? {};
    const needsAgent = Number(answers.needs_agent?.noul ?? 1);
    const intent = answers.intent?.choice ?? "other";
    return {
      needsAgent,
      intent,
      intentConfidence: Number(answers.intent?.confidence ?? 0),
      probabilities: answers.intent?.probabilities ?? null,
      usage: decision.usage ?? null,
    };
  }
}
