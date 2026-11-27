/**
 * SkyNet — данные и «мозг» чат-помощника (демоверсия).
 *
 * Здесь нет ИИ и сетевых вызовов: это детерминированный сценарий на моковых
 * данных, чтобы отдать UI и проверить сценарии ТЗ. Чтобы подключить настоящего
 * агента — замените createSession() на вызов бэкенда, сохранив формат turn.
 *
 *   const s = createSession()
 *   s.start()                -> turn
 *   s.send('Ленинградский 12')-> turn
 *   s.pick('tariff:skynet-400') -> turn
 *
 * turn    = { messages, chips, step, progress }
 * message = { id, from: 'bot'|'user', kind, text?, data? }
 * kind    = 'text' | 'address' | 'speeds' | 'tariffs' | 'notice' | 'router' |
 *           'summary' | 'form' | 'success' | 'request'
 */

export const BRAND = {
  name: 'SkyNet',
  phone: '8 800 555-35-35',
  area: 'Выборгский район Ленинградской области',
};

/* ------------------------------------------------------------------ */
/* Тарифы: названия и цены взяты с skynet.ru/internet                  */
/* ------------------------------------------------------------------ */
export const TARIFFS = [
  {
    id: 'skynet-100',
    name: 'Хочу СкайНэт 100',
    speed: 100,
    price: 325,
    priceAfter: 450,
    promoMonths: 6,
    promo: true,
    pitch: 'Общение, учёба и работа',
    facts: ['4K-фильм (10 ГБ) — ~13 минут', 'два видеозвонка одновременно', 'до 3 устройств без тормозов'],
  },
  {
    id: 'skynet-400',
    name: 'Хочу СкайНэт 400',
    speed: 400,
    price: 575,
    priceAfter: 750,
    promoMonths: 6,
    promo: true,
    extra: ['Внешний IP'],
    pitch: 'Стриминг и онлайн-игры',
    facts: ['4K-фильм — ~3 минуты', '4K на телевизоре + два звонка', 'до 6 устройств одновременно'],
  },
  {
    id: 'skynet-1000',
    name: 'Хочу СкайНэт 1000',
    speed: 1000,
    price: 540,
    priceAfter: 900,
    promoMonths: 6,
    promo: true,
    extra: ['Внешний IP'],
    pitch: 'Гигабит для максимальных задач',
    facts: ['игра 80 ГБ — ~11 минут', '4K на двух телевизорах сразу', '10+ устройств без очередей'],
  },
  { id: 't-100', name: 'T-100', speed: 100, price: 450, base: true, pitch: 'Базовый тариф', facts: ['4K-фильм — ~13 минут', 'до 3 устройств'] },
  { id: 't-400', name: 'T-400', speed: 400, price: 750, base: true, pitch: 'Базовый тариф', facts: ['4K-фильм — ~3 минуты', 'до 6 устройств'] },
  { id: 't-1000', name: 'T-1000', speed: 1000, price: 900, base: true, pitch: 'Базовый тариф', facts: ['игра 80 ГБ — ~11 минут', '10+ устройств'] },
];

/* ------------------------------------------------------------------ */
/* Роутеры: каталог SkyNet + старый роутер для проверки               */
/* ------------------------------------------------------------------ */
export const ROUTERS = [
  {
    id: 'wr740n',
    name: 'TP-Link TL-WR740N',
    port: 100,
    wifi: 'Wi-Fi 4 (802.11n)',
    wifiSpeed: 60,
    price: 0,
    legacy: true,
  },
  {
    id: 'cudy-wr3000',
    name: 'Cudy WR3000',
    port: 1000,
    wifi: 'Wi-Fi 6',
    wifiSpeed: 700,
    price: 3500,
    shop: true,
    note: '4 гигабитных порта · 4 антенны',
  },
  {
    id: 'deco-m4',
    name: 'TP-Link Deco M4',
    port: 1000,
    wifi: 'Wi-Fi 5',
    wifiSpeed: 400,
    price: 16000,
    shop: true,
    note: 'mesh-набор из 3 устройств',
  },
];

/** Роутер, «угаданный» по возрасту покупки. */
export const AGE_ROUTERS = {
  old: { id: 'age-old', name: 'Роутер старше 5 лет', port: 100, wifi: 'Wi-Fi 4', wifiSpeed: 60, price: 0, guessed: true },
  mid: { id: 'age-mid', name: 'Роутер 3–5 лет', port: 1000, wifi: 'Wi-Fi 5', wifiSpeed: 350, price: 0, guessed: true },
  new: { id: 'age-new', name: 'Роутер моложе 3 лет', port: 1000, wifi: 'Wi-Fi 6', wifiSpeed: 700, price: 0, guessed: true },
};

/* ------------------------------------------------------------------ */
/* Учебная база покрытия                                              */
/* ------------------------------------------------------------------ */
export const ADDRESSES = [
  { id: 'len-12', short: 'Ленинградский 12', street: 'ленинградский', house: '12', display: 'Ленинградский пр., 12', promos: true, gigabit: true },
  { id: 'zhel-5', short: 'Железнодорожная 5', street: 'железнодорожная', house: '5', display: 'ул. Железнодорожная, 5', promos: false, gigabit: false },
  { id: 'sad-3', short: 'Садовая 3', street: 'садовая', house: '3', display: 'ул. Садовая, 3', promos: true, gigabit: true },
  { id: 'prim-8', short: 'Приморское 8', street: 'приморское', house: '8', display: 'Приморское шоссе, 8', promos: true, gigabit: false },
];

/* ------------------------------------------------------------------ */
/* Хелперы                                                            */
/* ------------------------------------------------------------------ */
const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ')
    .trim();

// \b в JS не работает с кириллицей — границы задаём явно
const STOP_WORDS =
  /(?:^|\s)(?:улица|ул|дом|д|квартира|кв|проспект|пр|переулок|пер|шоссе|ш|бульвар|б-р|набережная|наб|площадь|пл|корпус|корп|строение|стр)(?=\s|$)/g;

/** «ул. Ленинградский, д. 12» -> { street: 'ленинградский', house: '12' } */
export function parseAddress(raw) {
  let s = norm(raw).replace(/[.,;]/g, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(STOP_WORDS, ' ').replace(/\s+/g, ' ').trim();
  const m = s.match(/^(.*?)\s+(\d+\s*[а-я]?)(?=\s|$)/);
  if (!m || !m[1]) return null;
  return { street: m[1].trim(), house: m[2].replace(/\s+/g, '') };
}

/** Поиск дома в базе покрытия. Принимает и текст, и id адреса. */
export function lookup(raw) {
  if (!raw) return null;
  const byId = ADDRESSES.find((a) => a.id === raw);
  if (byId) return byId;
  const parsed = parseAddress(raw);
  if (!parsed) return null;
  return (
    ADDRESSES.find(
      (a) =>
        a.house === parsed.house &&
        (a.street === parsed.street ||
          a.street.startsWith(parsed.street) ||
          parsed.street.startsWith(a.street)),
    ) || null
  );
}

/** Какие тарифы реально доступны по адресу (акционные ИЛИ базовые, не вместе). */
export function availableTariffs(address) {
  return TARIFFS.filter((t) => (address.promos ? !!t.promo : !!t.base))
    .filter((t) => address.gigabit || t.speed <= 400)
    .sort((a, b) => a.speed - b.speed || a.price - b.price);
}

/** Ищет любой известный дом, упомянутый внутри свободной фразы. */
export function findAddressInText(raw) {
  const t = norm(raw);
  for (const a of ADDRESSES) {
    if (t.includes(a.street) && new RegExp(`(^|\\D)${a.house}(\\D|$)`).test(t)) return a;
  }
  return null;
}

export function hasPromos(address) {
  return address.promos && TARIFFS.some((t) => t.promo);
}

/* --- подбор скорости по бытовым ответам --- */
const PEOPLE_SCORE = { 1: 0, 2: 1, '3-4': 2, '5+': 3 };
const CALLS_SCORE = { yes: 1, sometimes: 0.5, no: 0 };
const MEDIA_SCORE = { heavy: 2, hd: 1, light: 0 };

export function usageScore(u) {
  return (PEOPLE_SCORE[u.people] ?? 1) + (CALLS_SCORE[u.calls] ?? 0) + (MEDIA_SCORE[u.media] ?? 0);
}

export function targetSpeed(score) {
  if (score >= 3.5) return 1000;
  if (score >= 1.5) return 400;
  return 100;
}

/** Рекомендация: основной тариф + альтернатива дешевле/проще. */
export function buildOffer(address, usage) {
  const list = availableTariffs(address);
  const target = targetSpeed(usageScore(usage));
  const enough = list.filter((t) => t.speed >= target);
  const rec = enough[0] || list[list.length - 1];
  const alt = [...list].filter((t) => t.id !== rec.id).sort((a, b) => a.price - b.price)[0] || null;
  return { list, target, rec, alt };
}

/* --- проверка роутера --- */
export function checkRouter(router, speed) {
  const cable = Math.min(router.port, speed);
  const wifi = Math.min(router.wifiSpeed, speed);
  let verdict = 'ok';
  if (router.port < speed) verdict = 'bottleneck';
  else if (router.wifiSpeed < speed * 0.75) verdict = 'partial';
  return {
    verdict,
    cable,
    wifi,
    ratio: Math.round(speed / Math.max(router.port, 1)),
    speed,
  };
}

/** Самый дешёвый роутер из каталога, который не режет скорость. */
export function suggestRouter(speed) {
  return (
    [...ROUTERS].filter((r) => r.shop && r.port >= speed).sort((a, b) => a.price - b.price)[0] || null
  );
}

/** «Гигабит», «400 Мбит/с» — как называть скорость в тексте. */
export function speedLabel(speed) {
  if (speed >= 1000) return 'гигабит';
  return `${speed} Мбит/с`;
}

const money = (n) => `${new Intl.NumberFormat('ru-RU').format(n)} ₽`;

/* ------------------------------------------------------------------ */
/* Сессия диалога                                                     */
/* ------------------------------------------------------------------ */
export function createSession() {
  let seq = 0;
  const nextId = () => `m${++seq}`;

  const bot = (text) => ({ id: nextId(), from: 'bot', kind: 'text', text });
  const card = (kind, data) => ({ id: nextId(), from: 'bot', kind, data });
  const user = (text) => ({ id: nextId(), from: 'user', kind: 'text', text });
  const chip = (id, label, extra = {}) => ({ id, label, ...extra });

  const PROGRESS = {
    welcome: 0.06,
    address: 0.18,
    'no-coverage': 0.2,
    requested: 1,
    people: 0.32,
    calls: 0.44,
    media: 0.56,
    offer: 0.68,
    router: 0.78,
    'router-model': 0.8,
    'router-age': 0.8,
    verdict: 0.88,
    summary: 0.94,
    order: 0.97,
    done: 1,
  };

  const state = {
    step: 'welcome',
    address: null,
    usage: {},
    offer: null,
    tariff: null,
    router: null,
    routerOwn: false,
    upgrade: null,
    request: null,
    order: null,
  };

  const turn = (messages, chips, step) => {
    state.step = step;
    state.lastChips = chips || [];
    return { messages, chips: state.lastChips, step, progress: PROGRESS[step] ?? 0.5 };
  };

  /* ---------------- шаги ---------------- */

  const resetState = () => {
    Object.assign(state, {
      address: null, usage: {}, offer: null, tariff: null, router: null,
      routerOwn: false, upgrade: null, request: null, order: null, lastChips: null,
    });
  };

  const start = () =>
    turn(
      [
        bot('Привет! Я СкайНэт-облако — помощник по домашнему интернету 👋'),
        bot('Подберу тариф под ваш дом и проверю, потянет ли его ваш роутер. Займёт минуту.'),
      ],
      [chip('start', 'Подобрать тариф', { primary: true }), chip('how', 'Как это работает?')],
      'welcome',
    );

  const how = () =>
    turn(
      [
        bot(
          'Всё просто, три шага:\n' +
            '1. Проверю адрес — покажу только те тарифы, что реально работают в вашем доме.\n' +
            '2. Спрошу пару бытовых вещей: сколько человек, что смотрите, работаете ли из дома.\n' +
            '3. Проверю роутер и соберу готовую заявку с адресом и комплектом.',
        ),
      ],
      [chip('start', 'Подобрать тариф', { primary: true })],
      'welcome',
    );

  const askAddress = () =>
    turn(
      [
        bot(
          'Начнём с адреса. Напишите улицу и номер дома — например, «Ленинградский 12».\n' +
            'По адресу сразу видно, какие акции и скорости вам доступны.',
        ),
      ],
      ADDRESSES.map((a) => chip(`addr:${a.id}`, a.short)),
      'address',
    );

  const addressFound = (addr) => {
    const list = availableTariffs(addr);
    const speeds = list.map((t) => t.speed);
    const maxSpeed = Math.max(...speeds);
    return turn(
      [
        card('address', {
          display: addr.display,
          maxSpeed,
          promos: hasPromos(addr),
          count: list.length,
        }),
        bot('Дом нашёлся ✅'),
        bot('Сколько человек будет пользоваться интернетом одновременно?'),
      ],
      [
        chip('people:1', '1'),
        chip('people:2', '2'),
        chip('people:3-4', '3–4'),
        chip('people:5+', '5+'),
      ],
      'people',
    );
  };

  const addressMissing = (raw) =>
    turn(
      [
        bot(
          `«${raw}» нет в базе покрытия — возможно, дом новый или я не узнал адрес.\n` +
            'Могу зафиксировать заявку на проверку технической возможности: инженеры уточнят и перезвонят.',
        ),
      ],
      [chip('request:create', 'Проверить адрес', { primary: true }), chip('address:retry', 'Ввести другой адрес')],
      'no-coverage',
    );

  const requestCreated = () => {
    const number = `ЗП-${1000 + Math.floor(Math.random() * 8999)}`;
    state.request = { number, address: state.address?.display || '' };
    return turn(
      [
        card('request', state.request),
        bot('Заявка на проверку принята. Уточним возможность подключения по адресу и перезвоним в течение часа.'),
      ],
      [chip('address:retry', 'Проверить другой адрес')],
      'requested',
    );
  };

  const askCalls = () =>
    turn(
      [bot('Бывают одновременные видеозвонки или учёба онлайн?')],
      [chip('calls:yes', 'Да, часто'), chip('calls:sometimes', 'Иногда'), chip('calls:no', 'Нет')],
      'calls',
    );

  const askMedia = () =>
    turn(
      [bot('Что обычно делаете в сети?')],
      [
        chip('media:heavy', '4K-видео и игры'),
        chip('media:hd', 'HD-сериалы'),
        chip('media:light', 'Соцсети, браузер'),
      ],
      'media',
    );

  const showOffer = () => {
    const offer = buildOffer(state.address, state.usage);
    state.offer = offer;
    const messages = [
      bot(
        `Понял вас. Комфортно будет на ${speedLabel(offer.target)} — вот что это на практике и без цифр:`,
      ),
      card('speeds', { target: offer.target }),
      card('tariffs', {
        items: [offer.rec, offer.alt].filter(Boolean),
        recId: offer.rec.id,
      }),
    ];
    if (!hasPromos(state.address)) {
      messages.push(
        card('notice', {
          tone: 'info',
          title: 'Акционные тарифы в этом доме не действуют',
          text:
            'Скидочные тарифы «Хочу СкайНэт» включены только по списку адресов. По вашему адресу подключаются базовые T-тарифы — их цена и есть та цена, которую вы будете платить.',
        }),
      );
    }
    const chips = hasPromos(state.address) ? [] : [chip('promo:why', 'Почему акция не действует?')];
    return turn(messages, chips, 'offer');
  };

  const explainPromo = () =>
    turn(
      [
        bot(
          '«Хочу СкайНэт 100/400/1000» — это акция: она включена только для домов из списка, где уже есть техническая возможность.\n' +
            'По вашему адресу её нет, поэтому я не показываю акционную цену — вместо неё честная цена базового тарифа.',
        ),
      ],
      [chip('offer:back', 'Вернуться к тарифам')],
      'offer',
    );

  const chooseTariff = (id) => {
    const t = TARIFFS.find((x) => x.id === id);
    state.tariff = t;
    return turn(
      [
        bot(
          `Отличный выбор: ${t.name} — ${speedLabel(t.speed)}.\n` +
            (t.priceAfter
              ? `Первые ${t.promoMonths} месяцев ${money(t.price)} в месяц, дальше ${money(t.priceAfter)} — как базовый тариф.`
              : `${money(t.price)} в месяц, без промо-условий.`),
        ),
        bot(
          'Теперь про роутер. Часто «интернет медленнее тарифа» — это не провайдер, а старый роутер, который обрезает скорость.',
        ),
        bot('Какой у вас роутер?'),
      ],
      [
        chip('router:model', 'Знаю модель'),
        chip('router:age', 'Не знаю, покупал давно'),
        chip('router:none', 'Роутера нет'),
      ],
      'router',
    );
  };

  const askRouterModel = () =>
    turn(
      [bot('Напишите модель — например, TP-Link TL-WR740N. Или выберите из частых:')],
      [
        chip('model:wr740n', 'TP-Link TL-WR740N'),
        chip('model:cudy-wr3000', 'Cudy WR3000'),
        chip('router:age', 'Не помню модель'),
      ],
      'router-model',
    );

  const askRouterAge = () =>
    turn(
      [bot('Когда примерно покупали роутер?')],
      [
        chip('age:old', 'Больше 5 лет назад'),
        chip('age:mid', '3–5 лет назад'),
        chip('age:new', 'Меньше 3 лет'),
      ],
      'router-age',
    );

  const routerVerdict = (router) => {
    state.router = router;
    const t = state.tariff;
    const check = checkRouter(router, t.speed);
    const messages = [];

    if (check.verdict === 'bottleneck') {
      messages.push(
        bot(
          `Нашёл узкое место ⚠️ У «${router.name}» порты до ${router.port} Мбит/с.`,
        ),
        bot(
          `В тарифе «${t.name}» она пропустит максимум ~${check.cable} Мбит/с — в ${check.ratio} раз меньше.\n` +
            'Скорость упрётся в роутер, а не в провайдера: переплата за скорость будет незаметна.',
        ),
        card('router', {
          router,
          check,
          upgrade: suggestRouter(t.speed),
          speed: t.speed,
        }),
      );
      return turn(messages, [chip('router:add', 'Добавить роутер', { primary: true }), chip('router:keep', 'Оставить мой')], 'verdict');
    }

    if (check.verdict === 'partial') {
      const worthUpgrade = t.speed >= 400;
      messages.push(
        bot(`По кабелю «${router.name}» отдаст все ${speedLabel(t.speed)}, а по Wi-Fi — около ${check.wifi} Мбит/с.`),
        bot(
          worthUpgrade
            ? `Так работает ${router.wifi}: телефонам хватает, но «выжать» тариф по воздуху не получится.\nЗамена на Wi-Fi 6 вернёт скорость в комнатах.`
            : `Так работает ${router.wifi}. Для тарифа ${speedLabel(t.speed)} этого достаточно — менять роутер не обязательно.`,
        ),
      );
      if (worthUpgrade) {
        messages.push(card('router', { router, check, upgrade: suggestRouter(t.speed), speed: t.speed }));
      }
      return turn(
        messages,
        worthUpgrade
          ? [chip('router:add', 'Добавить роутер'), chip('router:keep', 'Оставить мой', { primary: true })]
          : [chip('to:summary', 'К заявке', { primary: true })],
        'verdict',
      );
    }

    messages.push(
      bot(`Проверил: «${router.name}» справится с ${speedLabel(t.speed)}.`),
      bot(`По кабелю — до ${check.cable} Мбит/с, по Wi-Fi — около ${check.wifi}. Для ваших задач достаточно.`),
    );
    return turn(messages, [chip('to:summary', 'К заявке', { primary: true })], 'verdict');
  };

  const routerUnknown = () =>
    turn(
      [
        bot(
          'Не узнал модель. Напишите её как на наклейке снизу роутера (например, «Keenetic Giga» или «Cudy WR3000») — или уточним по возрасту покупки.',
        ),
      ],
      [chip('router:age', 'Не помню модель'), chip('router:none', 'Роутера нет')],
      'router-model',
    );

  const summary = () => {
    const t = state.tariff;
    const r = state.upgrade || (state.routerOwn ? state.router : null);
    const monthly = t.price;
    const oneTime = state.upgrade ? state.upgrade.price : 0;
    state.order = {
      address: state.address.display,
      tariff: t,
      router: state.upgrade || null,
      ownRouter: state.routerOwn ? state.router : null,
      monthly,
      oneTime,
    };
    return turn(
      [
        card('summary', state.order),
      ],
      [chip('order:start', 'Оформить заявку', { primary: true }), chip('offer:back', 'Изменить тариф')],
      'summary',
    );
  };

  const orderForm = () => turn([card('form', { ...state.order })], [], 'order');

  const orderDone = (payload) => {
    const number = `SK-${1000 + Math.floor(Math.random() * 8999)}`;
    state.order = { ...state.order, ...payload, number };
    return turn(
      [
        card('success', {
          number,
          address: state.order.address,
          tariffName: state.order.tariff.name,
          routerName: state.upgrade?.name || null,
        }),
        bot('Заявка ушла в работу. Перезвоним в течение 15 минут, чтобы согласовать дату подключения.'),
      ],
      [chip('restart', 'Подобрать другой тариф')],
      'done',
    );
  };

  /* ---------------- свободные вопросы (поисковая строка) ---------------- */

  const greetAgain = () =>
    turn([bot('На связи 👋 Давайте подберём тариф — начнём с адреса?')],
         [chip('start', 'Подобрать тариф', { primary: true })], state.step);

  const helpSpeed = () =>
    turn([
      bot('Если по-простому:\n100 Мбит/с — HD-видео, два видеозвонка, 3 устройства.\n400 — 4K на телевизоре и 6 устройств.\nГигабит — 4K на двух экранах, тяжёлые игры и 10+ устройств.'),
      card('speeds', { target: 0 }),
    ], [chip('start', 'Подобрать под свои задачи', { primary: true })], state.step);

  const helpRouter = () => {
    if (!state.tariff) {
      return turn([
        bot('Смотреть надо на два числа: порты (100 или 1000 Мбит/с) и Wi-Fi (4, 5 или 6). Если порты до 100 — всё, что выше 100 Мбит/с, обрежется: скорость упрётся в роутер, а не в провайдера.'),
        bot('Проверю ваш роутер, когда выберем тариф, иначе не с чем сравнивать.'),
      ], [chip('start', 'Подобрать тариф', { primary: true })], state.step);
    }
    return turn(
      [bot(`Хорошо, тариф «${state.tariff.name}». Назовите модель роутера — проверю, потянет ли.`)],
      [chip('router:model', 'Назвать модель', { primary: true })],
      'router',
    );
  };

  const helpPromo = () =>
    turn([
      bot('Акционные «Хочу СкайНэт» действуют только по списку адресов — поэтому цены 325 / 575 / 540 ₽ видно не у всех. Там, где акции нет, подключается базовый T-тариф: честная цена без сюрприза после промо.'),
    ], [chip('start', 'Проверить мой адрес', { primary: true })], state.step);

  const helpPrice = () => {
    const addr = state.address && lookup(state.address.display || '');
    if (addr) {
      return turn(
        [bot(`Цены по адресу «${addr.display}»:`), card('tariffs', { items: availableTariffs(addr), recId: '' })],
        [chip('start', 'Подобрать под задачи', { primary: true })],
        'offer',
      );
    }
    return turn(
      [bot('Цена зависит от дома: акции действуют не везде. Напишите адрес — покажу точные цены.')],
      [chip('start', 'Указать адрес', { primary: true })],
      state.step,
    );
  };

  const helpOrder = () => {
    if (state.order) return orderForm();
    return turn(
      [bot('Сначала соберём комплект: адрес → задачи → тариф → роутер. Это минута.')],
      [chip('start', 'Подобрать тариф', { primary: true })],
      state.step,
    );
  };

  const fallback = () =>
    turn(
      [bot('Могу подобрать тариф по вашему адресу, проверить роутер или объяснить разницу скоростей. С чего начнём?')],
      [chip('start', 'Подобрать тариф', { primary: true }), chip('ask:router', 'Про роутер'), chip('ask:speed', 'Про скорость')],
      state.step,
    );

  const addressNudge = () =>
    turn(
      [bot('Не нашёл адрес в сообщении. Напишите улицу и номер дома — например, «Ленинградский 12».')],
      [chip('start', 'Ввести адрес', { primary: true })],
      state.step,
    );

  /** Ответ словами на текущий вопрос — чтобы можно было просто напечатать ответ. */
  const word = (alts) => new RegExp(`(^|[^а-яёa-z0-9])(${alts})($|[^а-яёa-z0-9])`, 'i');

  const tryAnswerByText = (t) => {
    if (state.step === 'people') {
      if (word('5|пять|пятеро|шесть|много|больше').test(t)) return (state.usage.people = '5+'), askCalls();
      if (word('3|4|трое|четверо|три|четыре').test(t)) return (state.usage.people = '3-4'), askCalls();
      if (word('2|двое|два|пара').test(t)) return (state.usage.people = '2'), askCalls();
      if (word('1|один|одна|сам|сама').test(t)) return (state.usage.people = '1'), askCalls();
    }
    if (state.step === 'calls') {
      if (word('нет|никогда|не бывает').test(t)) return (state.usage.calls = 'no'), askMedia();
      if (word('да|конечно|часто|постоянно|yes').test(t)) return (state.usage.calls = 'yes'), askMedia();
      if (word('иногда|бывает|редко').test(t)) return (state.usage.calls = 'sometimes'), askMedia();
    }
    if (state.step === 'media') {
      if (word('4k|игр|игры|играю|тяж|ps5|xbox|стрим').test(t)) return (state.usage.media = 'heavy'), showOffer();
      if (word('hd|сериал|сериалы|фильм|кино|ютуб').test(t)) return (state.usage.media = 'hd'), showOffer();
      if (word('соцсет|браузер|серфинг|почт|новост').test(t)) return (state.usage.media = 'light'), showOffer();
    }
    return null;
  };

  /* ---------------- публичный API ---------------- */

  function handleAddress(raw) {
    const addr = lookup(raw);
    if (!addr) {
      state.address = { display: raw.trim() };
      return addressMissing(raw.trim());
    }
    state.address = addr;
    return addressFound(addr);
  }

  return {
    get state() {
      return state;
    },
    start,

    send(text) {
      const raw = String(text || '').trim();
      if (!raw) return this.start();
      const t = norm(raw);

      // модель роутера на шаге выбора роутера
      if (state.step === 'router-model') {
        const found = ROUTERS.find(
          (r) => t.includes(norm(r.name).slice(0, 6)) || t.includes(norm(r.id)),
        );
        if (found) return routerVerdict(found);
        if (/(нет|без)/.test(t)) return routerVerdict({ ...AGE_ROUTERS.old, guessed: false });
      }

      // адрес внутри фразы — самое частое в поисковой строке
      const inText = findAddressInText(raw);
      if (inText) {
        state.address = inText;
        return addressFound(inText);
      }
      if (state.step === 'address' || state.step === 'no-coverage') {
        if (parseAddress(raw)) return handleAddress(raw);
      }

      // ответ словами на текущий вопрос
      const byText = tryAnswerByText(t);
      if (byText) return byText;

      // намерения
      if (/(привет|здравств|добрый|hi\b|hello|ку)/.test(t)) return greetAgain();
      if (/(роутер|вай-?фай|wi-?fi|mesh|keenetic|cudy)/.test(t)) return helpRouter();
      if (/(акци|скидк|промо|дешев|выгод)/.test(t)) return helpPromo();
      if (/(цен|стои|сколько|почем|рубл)/.test(t)) return helpPrice();
      if (/(гигабит|мбит|скорост|1000|400|100\b)/.test(t)) return helpSpeed();
      if (/(подключ|заявк|оформ|заказ)/.test(t)) return helpOrder();

      if (state.step === 'address' || state.step === 'no-coverage') return addressNudge();
      return fallback();
    },

    pick(id, payload) {
      if (id === 'start') return askAddress();
      if (id === 'how') return how();
      if (id === 'ask:router') return helpRouter();
      if (id === 'ask:speed') return helpSpeed();
      if (id === 'restart') {
        resetState();
        return start();
      }

      if (id.startsWith('addr:')) return handleAddress(id.slice(5));
      if (id === 'address:retry') return askAddress();
      if (id === 'request:create') return requestCreated();

      if (id.startsWith('people:')) {
        state.usage.people = id.slice(7);
        return askCalls();
      }
      if (id.startsWith('calls:')) {
        state.usage.calls = id.slice(6);
        return askMedia();
      }
      if (id.startsWith('media:')) {
        state.usage.media = id.slice(6);
        return showOffer();
      }

      if (id.startsWith('tariff:')) return chooseTariff(id.slice(7));
      if (id === 'offer:back') return showOffer();
      if (id === 'promo:why') return explainPromo();

      if (id === 'router:model') return askRouterModel();
      if (id === 'router:age') return askRouterAge();
      if (id === 'router:none') {
        const up = suggestRouter(state.tariff.speed) || ROUTERS[1];
        state.upgrade = up;
        return turn(
          [
            bot('Роутера нет — подберу модель из каталога SkyNet. Она раскроет скорость тарифа по кабелю и по Wi-Fi.'),
            card('router', { router: null, check: null, upgrade: up, speed: state.tariff.speed }),
          ],
          [chip('router:add', 'Добавить в заявку', { primary: true }), chip('router:keep', 'Пока без роутера')],
          'verdict',
        );
      }
      if (id.startsWith('model:')) {
        const r = ROUTERS.find((x) => x.id === id.slice(6));
        return r ? routerVerdict(r) : routerUnknown();
      }
      if (id.startsWith('age:')) return routerVerdict(AGE_ROUTERS[id.slice(4)] || AGE_ROUTERS.old);

      if (id === 'router:add') {
        state.upgrade = suggestRouter(state.tariff.speed) || ROUTERS[1];
        state.routerOwn = false;
        return summary();
      }
      if (id === 'router:keep') {
        state.upgrade = null;
        state.routerOwn = !!state.router;
        return summary();
      }
      if (id === 'to:summary') {
        state.routerOwn = !!state.router && !state.upgrade;
        return summary();
      }
      if (id === 'order:start') return orderForm();
      if (id === 'order:submit') return orderDone(payload || {});

      return turn([bot('Не понял команду — нажмите кнопку ниже 🙂')], [], state.step);
    },

    submit(payload) {
      return orderDone(payload || {});
    },
  };
}
