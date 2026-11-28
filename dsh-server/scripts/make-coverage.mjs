#!/usr/bin/env node
/**
 * Генератор синтетических данных покрытия SkyNet по Санкт-Петербургу.
 *
 *   node scripts/make-coverage.mjs
 *   node scripts/make-coverage.mjs --seed 42
 *
 * Пишет data/coverage.json (рядом с каталогом scripts) и печатает сводку.
 * Без внешних зависимостей, детерминированный PRNG: один seed — один и тот же
 * файл. Названия улиц — реальные улицы Санкт-Петербурга, номера домов и
 * распределение покрытия синтетические; данные не описывают реальное покрытие.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.join(SCRIPT_DIR, "..", "data", "coverage.json");
const DEFAULT_SEED = 20261128;
const GENERATED_AT = "2026-11-28T00:00:00.000Z";
const CITY = "Санкт-Петербург";

const STATUSES = ["connected", "in_progress", "none"];
const TECHNOLOGIES = ["fiber", "twisted"];

/**
 * Профили по географическим секторам:
 * север — оптика, запад — витая пара, восток — идёт подключение,
 * юг — подключения почти нет, центр — смешанный старый фонд.
 * ring описывает только удалённость и в распределении статусов не участвует.
 */
const SECTOR_PROFILE = {
  center: { connected: 0.6, in_progress: 0.15, none: 0.25, twisted: 0.45 },
  north: { connected: 0.76, in_progress: 0.14, none: 0.1, twisted: 0 },
  west: { connected: 0.65, in_progress: 0.1, none: 0.25, twisted: 1 },
  east: { connected: 0.27, in_progress: 0.52, none: 0.21, twisted: 0 },
  south: { connected: 0.12, in_progress: 0.13, none: 0.75, twisted: 0.5 },
};

const SECTOR_ORDER = ["north", "west", "east", "south", "center"];
const SECTOR_LABELS = {
  north: "север",
  west: "запад",
  east: "восток",
  south: "юг",
  center: "центр",
};

/** Привязка районов к сторонам света: север, запад, восток, юг, центр. */
const SECTOR_BY_ID = {
  primorsky: "north",
  vyborgsky: "north",
  vasileostrovsky: "west",
  krasnoselsky: "west",
  nevsky: "east",
  moskovsky: "south",
  kolpinsky: "south",
  central: "center",
  admiralteysky: "center",
  petrogradsky: "center",
};

/** Дома в кварталах: 8–10 на квартал, но не меньше 25 на район. */
const QUARTERS_PER_DISTRICT = 3;
const MIN_HOUSES_PER_DISTRICT = 25;
const QUARTER_MIN_HOUSES = 8;
const QUARTER_MAX_HOUSES = 10;
const PROMO_CHANCE = 0.18;
const PROMO_CODE = "start-200";

/**
 * Районы и кварталы. distance_km — условное расстояние от центра, монотонно
 * растёт от 1.5 до 18 км. Улицы — реальные улицы Санкт-Петербурга, дома
 * (номера и распределение покрытия) вымышлены.
 */
const DISTRICTS = [
  {
    id: "central",
    name: "Центральный",
    ring: "center",
    distance_km: 1.5,
    quarters: [
      { name: "Квартал у Невского", streets: ["Невский проспект", "Садовая улица"] },
      { name: "Квартал у Лиговского", streets: ["Лиговский проспект", "Гончарная улица"] },
      {
        name: "Квартал у Фонтанки",
        streets: ["набережная реки Фонтанки", "улица Рубинштейна"],
      },
    ],
  },
  {
    id: "admiralteysky",
    name: "Адмиралтейский",
    ring: "center",
    distance_km: 2.1,
    quarters: [
      {
        name: "Квартал у Адмиралтейства",
        streets: ["Адмиралтейский проспект", "набережная реки Мойки"],
      },
      { name: "Квартал у Сенной площади", streets: ["Садовая улица", "Гороховая улица"] },
      {
        name: "Квартал у Мариинского театра",
        streets: ["улица Декабристов", "Вознесенский проспект"],
      },
    ],
  },
  {
    id: "petrogradsky",
    name: "Петроградский",
    ring: "center",
    distance_km: 2.8,
    quarters: [
      {
        name: "Квартал у Петропавловской крепости",
        streets: ["Кронверкский проспект", "Каменноостровский проспект"],
      },
      {
        name: "Квартал на Большом проспекте",
        streets: ["Большой проспект П.С.", "Малый проспект П.С."],
      },
      {
        name: "Квартал у Карповки",
        streets: ["набережная реки Карповки", "улица Льва Толстого"],
      },
    ],
  },
  {
    id: "vasileostrovsky",
    name: "Василеостровский",
    ring: "middle",
    distance_km: 3.5,
    quarters: [
      {
        name: "Квартал у Биржи",
        streets: ["Университетская набережная", "набережная Лейтенанта Шмидта"],
      },
      {
        name: "Квартал на Среднем проспекте",
        streets: ["Средний проспект В.О.", "8-я линия В.О."],
      },
      {
        name: "Квартал на Большом проспекте В.О.",
        streets: ["Большой проспект В.О.", "Малый проспект В.О."],
      },
    ],
  },
  {
    id: "moskovsky",
    name: "Московский",
    ring: "middle",
    distance_km: 4.4,
    quarters: [
      {
        name: "Квартал у Московских ворот",
        streets: ["Московский проспект", "Киевская улица"],
      },
      {
        name: "Квартал на Кузнецовской",
        streets: ["Кузнецовская улица", "улица Фрунзе"],
      },
      {
        name: "Квартал у Парка Победы",
        streets: ["Бассейная улица", "Витебский проспект"],
      },
    ],
  },
  {
    id: "nevsky",
    name: "Невский",
    ring: "middle",
    distance_km: 5.6,
    quarters: [
      {
        name: "Квартал у Александра Невского",
        streets: ["проспект Обуховской Обороны", "улица Седова"],
      },
      {
        name: "Квартал у Володарского моста",
        streets: ["улица Бабушкина", "улица Дыбенко"],
      },
      {
        name: "Квартал на Большевиков",
        streets: ["проспект Большевиков", "Дальневосточный проспект"],
      },
    ],
  },
  {
    id: "primorsky",
    name: "Приморский",
    ring: "outer",
    distance_km: 7.4,
    quarters: [
      {
        name: "Квартал у Комендантского",
        streets: ["Комендантский проспект", "проспект Испытателей"],
      },
      {
        name: "Квартал на Савушкина",
        streets: ["улица Савушкина", "Приморский проспект"],
      },
      {
        name: "Квартал у Чёрной речки",
        streets: ["набережная Чёрной речки", "Богатырский проспект"],
      },
    ],
  },
  {
    id: "vyborgsky",
    name: "Выборгский",
    ring: "outer",
    distance_km: 10.1,
    quarters: [
      {
        name: "Квартал у Лесной",
        streets: ["Лесной проспект", "Большой Сампсониевский проспект"],
      },
      {
        name: "Квартал на Энгельса",
        streets: ["проспект Энгельса", "1-й Муринский проспект"],
      },
      {
        name: "Квартал у Озерков",
        streets: ["Выборгское шоссе", "проспект Тореза"],
      },
    ],
  },
  {
    id: "krasnoselsky",
    name: "Красносельский",
    ring: "outer",
    distance_km: 14.2,
    quarters: [
      {
        name: "Квартал на проспекте Ветеранов",
        streets: ["проспект Ветеранов", "улица Доблести"],
      },
      {
        name: "Квартал у Южно-Приморского парка",
        streets: ["улица Маршала Захарова", "проспект Народного Ополчения"],
      },
      {
        name: "Квартал у Сосновой Поляны",
        streets: ["улица Партизана Германа", "Красносельское шоссе"],
      },
    ],
  },
  {
    id: "kolpinsky",
    name: "Колпинский",
    ring: "outer",
    distance_km: 18.0,
    quarters: [
      {
        name: "Квартал у Ижорского завода",
        streets: ["улица Труда", "набережная реки Ижоры"],
      },
      {
        name: "Квартал на улице Ленина",
        streets: ["улица Ленина", "проспект Ленина"],
      },
      {
        name: "Квартал у Чухонки",
        streets: ["улица Красных Партизан", "улица Металлургов"],
      },
    ],
  },
];

/** mulberry32: маленький детерминированный PRNG, без зависимостей. */
function createRng(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (maxExclusive) => Math.floor(next() * maxExclusive),
    pick: (items) => items[Math.floor(next() * items.length)],
  };
}

function shuffle(items, rng) {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = rng.int(i + 1);
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

/**
 * Набор статусов района по профилю сектора. Пропорции задаются явно, затем
 * перемешиваются, поэтому направление сохраняется при любом seed, а каждый
 * статус гарантированно встречается хотя бы один раз.
 */
function makeStatusBag(sector, total, rng) {
  const profile = SECTOR_PROFILE[sector];
  const connected = Math.max(1, Math.round(total * profile.connected));
  const inProgress = Math.max(1, Math.round(total * profile.in_progress));
  const none = total - connected - inProgress;
  assert.ok(none >= 1, `${sector}: слишком мало домов для профиля`);
  const bag = [
    ...Array(connected).fill("connected"),
    ...Array(inProgress).fill("in_progress"),
    ...Array(none).fill("none"),
  ];
  assert.equal(bag.length, total);
  return shuffle(bag, rng);
}

/** Размеры кварталов 8–10, суммарно не меньше 25 домов на район. */
function makeQuarterSizes(rng) {
  const sizes = Array.from({ length: QUARTERS_PER_DISTRICT }, () =>
    QUARTER_MIN_HOUSES + rng.int(QUARTER_MAX_HOUSES - QUARTER_MIN_HOUSES + 1),
  );
  while (sizes.reduce((sum, size) => sum + size, 0) < MIN_HOUSES_PER_DISTRICT) {
    const candidates = sizes
      .map((size, index) => (size < QUARTER_MAX_HOUSES ? index : -1))
      .filter((index) => index >= 0);
    sizes[rng.pick(candidates)] += 1;
  }
  return sizes;
}

function pickFiberSpeed(rng) {
  const roll = rng.next();
  if (roll < 0.55) return 1000;
  if (roll < 0.85) return 500;
  return 300;
}

function pickEta(rng) {
  // День 10–359 високосного 2027 года: все даты заведомо валидны.
  const dayOfYear = 10 + rng.int(350);
  const date = new Date(Date.UTC(2027, 0, dayOfYear));
  return date.toISOString().slice(0, 10);
}

/** Уникальный в пределах города адрес: реальная улица, синтетический номер. */
function drawAddress(streets, usedAddresses, rng) {
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const street = rng.pick(streets);
    const house = String(1 + rng.int(120));
    const key = `${street}|${house}`;
    if (!usedAddresses.has(key)) {
      usedAddresses.add(key);
      return { street, house };
    }
  }
  throw new Error("не удалось подобрать уникальный адрес");
}

function makeHouse(status, address, sector, rng) {
  const base = { street: address.street, house: address.house, status };
  if (status === "connected") {
    const twisted = rng.next() < SECTOR_PROFILE[sector].twisted;
    return {
      ...base,
      technology: twisted ? "twisted" : "fiber",
      max_mbps: twisted ? 100 : pickFiberSpeed(rng),
      eta: null,
      promo: rng.next() < PROMO_CHANCE ? PROMO_CODE : null,
    };
  }
  if (status === "in_progress") {
    return {
      ...base,
      technology: "fiber",
      max_mbps: 1000,
      eta: pickEta(rng),
      promo: null,
    };
  }
  return { ...base, technology: null, max_mbps: null, eta: null, promo: null };
}

function buildCoverage(seed) {
  const rng = createRng(seed);
  const usedAddresses = new Set();
  const districts = DISTRICTS.map((district) => {
    const sector = SECTOR_BY_ID[district.id];
    const sizes = makeQuarterSizes(rng);
    const totalHouses = sizes.reduce((sum, size) => sum + size, 0);
    const statuses = makeStatusBag(sector, totalHouses, rng);

    let houseIndex = 0;
    const quarters = district.quarters.map((quarter, quarterIndex) => {
      const houses = [];
      for (let i = 0; i < sizes[quarterIndex]; i += 1) {
        const address = drawAddress(quarter.streets, usedAddresses, rng);
        houses.push(makeHouse(statuses[houseIndex], address, sector, rng));
        houseIndex += 1;
      }
      return {
        id: `${district.id}-q${quarterIndex + 1}`,
        name: quarter.name,
        houses,
      };
    });

    return {
      id: district.id,
      name: district.name,
      ring: district.ring,
      distance_km: district.distance_km,
      quarters,
    };
  });

  return {
    generated_at: GENERATED_AT,
    seed,
    city: CITY,
    districts,
  };
}

function isValidIsoDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Проверки контракта данных: статусы, поля, ETA, уникальность адресов. */
function validateCoverage(data) {
  assert.equal(data.generated_at, GENERATED_AT);
  assert.equal(data.city, CITY);
  assert.equal(data.districts.length, 10, "должно быть 10 районов");
  assert.equal(new Set(data.districts.map((d) => d.id)).size, 10, "id районов уникальны");

  const seenIds = new Set();
  const seenAddresses = new Set();
  let housesTotal = 0;

  for (const district of data.districts) {
    assert.ok(["center", "middle", "outer"].includes(district.ring), district.id);
    assert.ok(Number.isFinite(district.distance_km), district.id);
    assert.equal(district.quarters.length, 3, `${district.id}: нужно 3 квартала`);

    const districtStatuses = new Set();
    for (const quarter of district.quarters) {
      assert.ok(!seenIds.has(quarter.id), `повтор id квартала: ${quarter.id}`);
      seenIds.add(quarter.id);
      assert.ok(quarter.houses.length >= 8 && quarter.houses.length <= 10, quarter.id);

      for (const house of quarter.houses) {
        housesTotal += 1;
        assert.ok(STATUSES.includes(house.status), `${quarter.id}: статус ${house.status}`);
        districtStatuses.add(house.status);

        assert.equal(typeof house.street, "string");
        assert.ok(house.street.length > 0);
        assert.match(house.house, /^\d+$/);
        assert.ok(Number(house.house) >= 1 && Number(house.house) <= 120);

        const addressKey = `${house.street}|${house.house}`;
        assert.ok(!seenAddresses.has(addressKey), `повтор адреса: ${addressKey}`);
        seenAddresses.add(addressKey);

        if (house.status === "connected") {
          assert.ok(TECHNOLOGIES.includes(house.technology), `${addressKey}: technology`);
          assert.ok(Number.isInteger(house.max_mbps) && house.max_mbps > 0, addressKey);
          assert.equal(house.eta, null, `${addressKey}: eta только у in_progress`);
        } else if (house.status === "in_progress") {
          assert.ok(TECHNOLOGIES.includes(house.technology), `${addressKey}: technology`);
          assert.ok(Number.isInteger(house.max_mbps) && house.max_mbps > 0, addressKey);
          assert.ok(isValidIsoDate(house.eta), `${addressKey}: eta`);
          assert.ok(house.eta.startsWith("2027-"), `${addressKey}: eta должен быть в 2027`);
        } else {
          assert.equal(house.technology, null, `${addressKey}: none technology`);
          assert.equal(house.max_mbps, null, `${addressKey}: none max_mbps`);
          assert.equal(house.eta, null, `${addressKey}: none eta`);
        }

        if (house.promo !== null) {
          assert.equal(house.status, "connected", `${addressKey}: promo только у connected`);
          assert.equal(house.promo, PROMO_CODE, addressKey);
        }
      }
    }

    for (const status of STATUSES) {
      assert.ok(districtStatuses.has(status), `${district.id}: нет статуса ${status}`);
    }

    const sector = SECTOR_BY_ID[district.id];
    assert.ok(sector, `${district.id}: не задан сектор`);
    const districtHouses = district.quarters.flatMap((quarter) => quarter.houses);
    const countStatus = (status) =>
      districtHouses.filter((house) => house.status === status).length;
    const connectedCount = countStatus("connected");
    const inProgressCount = countStatus("in_progress");
    const noneCount = countStatus("none");
    const connectedTwisted = districtHouses.filter(
      (house) => house.status === "connected" && house.technology === "twisted",
    ).length;

    if (sector === "north") {
      assert.ok(
        connectedCount / districtHouses.length >= 0.6,
        `${district.id}: на севере должно быть много connected`,
      );
      assert.equal(connectedTwisted, 0, `${district.id}: на севере только оптика`);
    } else if (sector === "west") {
      assert.ok(
        connectedCount / districtHouses.length >= 0.5,
        `${district.id}: на западе должно быть много connected`,
      );
      assert.equal(
        connectedTwisted,
        connectedCount,
        `${district.id}: на западе только витая пара`,
      );
    } else if (sector === "east") {
      assert.ok(
        inProgressCount > connectedCount && inProgressCount / districtHouses.length >= 0.4,
        `${district.id}: на востоке должно доминировать in_progress`,
      );
    } else if (sector === "south") {
      assert.ok(
        noneCount / districtHouses.length >= 0.6,
        `${district.id}: на юге должно быть много none`,
      );
    }
  }

  assert.ok(housesTotal >= 250 && housesTotal <= 300, `домов ${housesTotal}, нужно 250–300`);
}

function summarize(data) {
  const houses = data.districts.flatMap((district) =>
    district.quarters.flatMap((quarter) => quarter.houses),
  );
  const quarters = data.districts.reduce((sum, district) => sum + district.quarters.length, 0);
  const byStatus = Object.fromEntries(STATUSES.map((status) => [status, 0]));
  const byTechnology = { fiber: 0, twisted: 0, none: 0 };
  const bySector = Object.fromEntries(
    SECTOR_ORDER.map((sector) => [
      sector,
      { districts: 0, houses: 0, connected: 0, in_progress: 0, none: 0 },
    ]),
  );
  let promo = 0;
  for (const district of data.districts) {
    const sectorStats = bySector[SECTOR_BY_ID[district.id]];
    sectorStats.districts += 1;
    for (const house of district.quarters.flatMap((quarter) => quarter.houses)) {
      byStatus[house.status] += 1;
      byTechnology[house.technology ?? "none"] += 1;
      sectorStats.houses += 1;
      sectorStats[house.status] += 1;
      if (house.promo) promo += 1;
    }
  }
  return { houses: houses.length, quarters, byStatus, byTechnology, bySector, promo };
}

function parseArgs(argv) {
  let seed = DEFAULT_SEED;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--seed" || arg.startsWith("--seed=")) {
      const raw = arg === "--seed" ? argv[(i += 1)] : arg.slice("--seed=".length);
      assert.ok(raw !== undefined && raw !== "", "для --seed нужно число");
      assert.match(raw, /^\d+$/, `seed должен быть неотрицательным целым: ${raw}`);
      seed = Number(raw);
      assert.ok(Number.isSafeInteger(seed), `seed вне безопасного диапазона: ${raw}`);
    } else if (arg === "--help" || arg === "-h") {
      console.log("Usage: node scripts/make-coverage.mjs [--seed N]");
      console.log(`  --seed N   seed PRNG (по умолчанию ${DEFAULT_SEED})`);
      process.exit(0);
    } else {
      throw new Error(`неизвестный аргумент: ${arg}`);
    }
  }
  return { seed };
}

function main() {
  const { seed } = parseArgs(process.argv.slice(2));
  const data = buildCoverage(seed);
  validateCoverage(data);
  const summary = summarize(data);

  mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  writeFileSync(OUT_PATH, `${JSON.stringify(data, null, 2)}\n`, "utf8");

  const displayPath = path.relative(process.cwd(), OUT_PATH) || OUT_PATH;
  console.log(`Записано: ${displayPath}`);
  console.log(
    `Районов: ${data.districts.length}, кварталов: ${summary.quarters}, домов: ${summary.houses}`,
  );
  console.log(
    `Статусы: connected ${summary.byStatus.connected}, ` +
      `in_progress ${summary.byStatus.in_progress}, none ${summary.byStatus.none}`,
  );
  console.log(
    `Технологии: fiber ${summary.byTechnology.fiber}, ` +
      `twisted ${summary.byTechnology.twisted}, без технологии ${summary.byTechnology.none}`,
  );
  const sectorLine = SECTOR_ORDER.map((sector) => {
    const stats = summary.bySector[sector];
    return (
      `${SECTOR_LABELS[sector]} ${stats.houses}/` +
      `${stats.connected}/${stats.in_progress}/${stats.none}`
    );
  }).join(", ");
  console.log(`Секторы (дома/connected/in_progress/none): ${sectorLine}`);
  console.log(`Промо ${PROMO_CODE}: ${summary.promo}; seed: ${data.seed}`);
}

try {
  main();
} catch (error) {
  console.error(`Ошибка: ${error.message}`);
  process.exitCode = 1;
}
