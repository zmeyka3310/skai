#!/usr/bin/env node
/**
 * Генератор синтетического покрытия SkyNet по всем улицам Санкт-Петербурга.
 *
 *   node scripts/make-coverage.mjs
 *   node scripts/make-coverage.mjs --seed 42
 *   node scripts/make-coverage.mjs --full
 *
 * По умолчанию строит полное покрытие: 18 районов, все улицы из
 * data/streets-spb.json и синтетические номера домов для каждой улицы.
 * Скрипт не ходит в сеть: список улиц зафиксирован в data/streets-spb.json.
 *
 * Формат: districts -> quarters -> houses (схема прежняя). Если JSON больше
 * 15 МБ, рядом пишется только coverage.json.gz; иначе — coverage.json.
 * Без внешних зависимостей, детерминированный PRNG: один seed — один файл.
 * Названия улиц настоящие, номера домов и покрытие синтетические.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(SCRIPT_DIR, "..", "data");
const STREETS_PATH = path.join(DATA_DIR, "streets-spb.json");
const OUT_JSON = path.join(DATA_DIR, "coverage.json");
const OUT_GZ = path.join(DATA_DIR, "coverage.json.gz");
const DEFAULT_SEED = 20261128;
const GENERATED_AT = "2026-11-28T00:00:00.000Z";
const CITY = "Санкт-Петербург";
const MAX_INLINE_BYTES = 15 * 1024 * 1024;

const STATUSES = ["connected", "in_progress", "none"];
const TECHNOLOGIES = ["fiber", "twisted"];
const PROMO_CODE = "start-200";
const PROMO_CHANCE = 0.18;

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

/**
 * Все 18 административных районов Санкт-Петербурга в порядке роста
 * условного расстояния от центра. ring — только геометрия, sector — профиль.
 */
const DISTRICTS = [
  { id: "central", name: "Центральный", ring: "center", distance_km: 1.5, sector: "center" },
  { id: "admiralteysky", name: "Адмиралтейский", ring: "center", distance_km: 2.1, sector: "center" },
  { id: "petrogradsky", name: "Петроградский", ring: "center", distance_km: 2.8, sector: "center" },
  { id: "vasileostrovsky", name: "Василеостровский", ring: "middle", distance_km: 3.5, sector: "west" },
  { id: "frunzensky", name: "Фрунзенский", ring: "middle", distance_km: 4.2, sector: "south" },
  { id: "moskovsky", name: "Московский", ring: "middle", distance_km: 4.8, sector: "south" },
  { id: "nevsky", name: "Невский", ring: "middle", distance_km: 5.6, sector: "east" },
  { id: "kirovsky", name: "Кировский", ring: "middle", distance_km: 6.2, sector: "south" },
  { id: "krasnogvardeysky", name: "Красногвардейский", ring: "middle", distance_km: 6.8, sector: "east" },
  { id: "vyborgsky", name: "Выборгский", ring: "middle", distance_km: 7.5, sector: "north" },
  { id: "kalininsky", name: "Калининский", ring: "outer", distance_km: 8.2, sector: "north" },
  { id: "primorsky", name: "Приморский", ring: "outer", distance_km: 9.5, sector: "north" },
  { id: "krasnoselsky", name: "Красносельский", ring: "outer", distance_km: 12.0, sector: "west" },
  { id: "pushkinsky", name: "Пушкинский", ring: "outer", distance_km: 14.0, sector: "south" },
  { id: "petrodvortsovy", name: "Петродворцовый", ring: "outer", distance_km: 15.5, sector: "west" },
  { id: "kolpinsky", name: "Колпинский", ring: "outer", distance_km: 16.5, sector: "south" },
  { id: "kurortny", name: "Курортный", ring: "outer", distance_km: 17.2, sector: "north" },
  { id: "kronshtadtsky", name: "Кронштадтский", ring: "outer", distance_km: 18.0, sector: "west" },
];

/** Правдоподобное число домов на улицу: зависит от типа улицы, 10–120. */
const HOUSE_RANGES = {
  улица: [30, 100],
  проспект: [50, 120],
  переулок: [10, 50],
  линия: [20, 80],
  набережная: [30, 100],
  шоссе: [40, 120],
  площадь: [10, 40],
  аллея: [10, 60],
  бульвар: [20, 70],
  проезд: [10, 60],
  дорога: [20, 80],
  дорожка: [10, 30],
  тупик: [10, 30],
};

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
 * перемешиваются: направление сохраняется при любом seed, а каждый статус
 * гарантированно встречается хотя бы один раз.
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

function drawHouseCount(type, rng) {
  const range = HOUSE_RANGES[type];
  assert.ok(range, `неизвестный тип улицы: ${type}`);
  assert.ok(range[0] >= 10 && range[1] <= 120 && range[0] <= range[1]);
  return range[0] + rng.int(range[1] - range[0] + 1);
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

function makeHouse(status, street, house, sector, rng) {
  const base = { street, house, status };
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

/** Три квартала на район — техническая алфавитная группировка улиц. */
function splitIntoQuarters(streets) {
  assert.ok(streets.length >= 3, "в районе должно быть минимум 3 улицы");
  const base = Math.floor(streets.length / 3);
  const remainder = streets.length % 3;
  const sizes = [base + (remainder > 0 ? 1 : 0), base + (remainder > 1 ? 1 : 0), base];
  const quarters = [];
  let offset = 0;
  for (let i = 0; i < sizes.length; i += 1) {
    quarters.push({
      name: `Квартал ${i + 1}`,
      streets: streets.slice(offset, offset + sizes[i]),
    });
    offset += sizes[i];
  }
  assert.equal(offset, streets.length);
  return quarters;
}

function loadStreetSource() {
  assert.ok(existsSync(STREETS_PATH), `нет файла со улицами: ${STREETS_PATH}`);
  const source = JSON.parse(readFileSync(STREETS_PATH, "utf8"));
  assert.ok(Array.isArray(source.districts), "в streets-spb.json нет districts");
  assert.equal(source.districts.length, DISTRICTS.length, "в источнике должны быть все 18 районов");

  const byDistrict = new Map();
  for (const district of source.districts) {
    assert.ok(Array.isArray(district.streets) && district.streets.length > 0, district.id);
    assert.ok(!byDistrict.has(district.id), `повтор района в источнике: ${district.id}`);
    byDistrict.set(district.id, district.streets);
  }
  assert.equal(byDistrict.size, DISTRICTS.length, "в источнике лишние районы");
  for (const district of DISTRICTS) {
    const streets = byDistrict.get(district.id);
    assert.ok(streets && streets.length > 0, `в источнике нет улиц района ${district.id}`);
  }
  return byDistrict;
}

function buildCoverage(seed, streetsByDistrict) {
  const rng = createRng(seed);
  const districts = DISTRICTS.map((district) => {
    const streetDefs = streetsByDistrict.get(district.id);
    const quarterDefs = splitIntoQuarters(streetDefs);

    const quarterPlans = quarterDefs.map((quarter) => ({
      name: quarter.name,
      streets: quarter.streets.map((street) => ({
        street,
        count: drawHouseCount(street.type, rng),
      })),
    }));
    const totalHouses = quarterPlans.reduce(
      (sum, quarter) => sum + quarter.streets.reduce((s, street) => s + street.count, 0),
      0,
    );
    const statuses = makeStatusBag(district.sector, totalHouses, rng);

    let statusIndex = 0;
    const quarters = quarterPlans.map((quarterPlan, quarterIndex) => {
      const houses = [];
      for (const streetPlan of quarterPlan.streets) {
        for (let number = 1; number <= streetPlan.count; number += 1) {
          houses.push(
            makeHouse(
              statuses[statusIndex],
              streetPlan.street.name,
              String(number),
              district.sector,
              rng,
            ),
          );
          statusIndex += 1;
        }
      }
      return {
        id: `${district.id}-q${quarterIndex + 1}`,
        name: quarterPlan.name,
        houses,
      };
    });
    assert.equal(statusIndex, totalHouses, `${district.id}: не все статусы назначены`);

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

/** Проверки контракта, полноты улиц, уникальности адресов и секторных правил. */
function validateCoverage(data, streetsByDistrict) {
  assert.deepEqual(Object.keys(data).sort(), ["city", "districts", "generated_at", "seed"].sort());
  assert.equal(data.generated_at, GENERATED_AT);
  assert.equal(data.city, CITY);
  assert.equal(data.districts.length, DISTRICTS.length);
  assert.deepEqual(
    data.districts.map((district) => district.id),
    DISTRICTS.map((district) => district.id),
  );

  const sourceStreets = new Set();
  for (const streets of streetsByDistrict.values()) {
    for (const street of streets) {
      assert.ok(street && typeof street.name === "string" && street.name.trim().length > 0);
      assert.ok(!sourceStreets.has(street.name), `повтор улицы в источнике: ${street.name}`);
      sourceStreets.add(street.name);
    }
  }

  const seenAddresses = new Set();
  const housesByStreet = new Map();
  let housesTotal = 0;

  for (let districtIndex = 0; districtIndex < data.districts.length; districtIndex += 1) {
    const district = data.districts[districtIndex];
    const config = DISTRICTS[districtIndex];
    assert.equal(district.name, config.name);
    assert.equal(district.ring, config.ring);
    assert.equal(district.distance_km, config.distance_km);
    assert.ok(
      districtIndex === 0 || district.distance_km > data.districts[districtIndex - 1].distance_km,
      "distance_km должен возрастать",
    );
    assert.equal(district.quarters.length, 3, `${district.id}: нужно 3 квартала`);

    const districtStatuses = new Set();
    const districtHouses = [];
    for (const quarter of district.quarters) {
      assert.match(quarter.id, new RegExp(`^${district.id}-q[1-3]$`));
      assert.equal(typeof quarter.name, "string");
      assert.ok(quarter.name.length > 0);
      assert.ok(quarter.houses.length > 0, `${quarter.id}: пустой квартал`);

      for (const house of quarter.houses) {
        housesTotal += 1;
        districtHouses.push(house);
        assert.ok(STATUSES.includes(house.status), `${quarter.id}: статус ${house.status}`);
        districtStatuses.add(house.status);

        assert.equal(typeof house.street, "string");
        assert.ok(house.street.trim().length > 0);
        assert.match(house.house, /^\d+$/);
        assert.ok(Number(house.house) >= 1 && Number(house.house) <= 120);

        const addressKey = `${house.street}|${house.house}`;
        assert.ok(!seenAddresses.has(addressKey), `повтор адреса: ${addressKey}`);
        seenAddresses.add(addressKey);

        if (!housesByStreet.has(house.street)) housesByStreet.set(house.street, []);
        housesByStreet.get(house.street).push(Number(house.house));

        if (house.status === "connected") {
          assert.ok(TECHNOLOGIES.includes(house.technology), `${addressKey}: technology`);
          assert.ok(Number.isInteger(house.max_mbps) && house.max_mbps > 0, addressKey);
          assert.equal(house.eta, null, `${addressKey}: eta только у in_progress`);
        } else if (house.status === "in_progress") {
          assert.equal(house.technology, "fiber", `${addressKey}: technology`);
          assert.equal(house.max_mbps, 1000, addressKey);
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

    const countStatus = (status) =>
      districtHouses.filter((house) => house.status === status).length;
    const connectedCount = countStatus("connected");
    const inProgressCount = countStatus("in_progress");
    const noneCount = countStatus("none");
    const connectedTwisted = districtHouses.filter(
      (house) => house.status === "connected" && house.technology === "twisted",
    ).length;

    if (config.sector === "north") {
      assert.ok(
        connectedCount / districtHouses.length >= 0.6,
        `${district.id}: на севере должно быть много connected`,
      );
      assert.equal(connectedTwisted, 0, `${district.id}: на севере только оптика`);
    } else if (config.sector === "west") {
      assert.ok(
        connectedCount / districtHouses.length >= 0.5,
        `${district.id}: на западе должно быть много connected`,
      );
      assert.equal(
        connectedTwisted,
        connectedCount,
        `${district.id}: на западе только витая пара`,
      );
    } else if (config.sector === "east") {
      assert.ok(
        inProgressCount > connectedCount && inProgressCount / districtHouses.length >= 0.4,
        `${district.id}: на востоке должно доминировать in_progress`,
      );
    } else if (config.sector === "south") {
      assert.ok(
        noneCount / districtHouses.length >= 0.6,
        `${district.id}: на юге должно быть много none`,
      );
    }
  }

  assert.equal(housesByStreet.size, sourceStreets.size, "не все улицы источника попали в данные");
  for (const street of sourceStreets) {
    assert.ok(housesByStreet.has(street), `в данных нет улицы: ${street}`);
  }
  for (const [street, numbers] of housesByStreet) {
    assert.ok(numbers.length >= 10 && numbers.length <= 120, `${street}: домов ${numbers.length}`);
    numbers.sort((a, b) => a - b);
    for (let i = 0; i < numbers.length; i += 1) {
      assert.equal(numbers[i], i + 1, `${street}: номера домов должны идти 1..N`);
    }
  }
  assert.ok(housesTotal >= 250000, `домов ${housesTotal}, ожидалось полное покрытие`);
}

function summarize(data) {
  const allHouses = data.districts.flatMap((district) =>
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
  const streets = new Set();
  const etas = [];
  let promo = 0;

  for (let i = 0; i < data.districts.length; i += 1) {
    const district = data.districts[i];
    const sectorStats = bySector[DISTRICTS[i].sector];
    sectorStats.districts += 1;
    for (const house of district.quarters.flatMap((quarter) => quarter.houses)) {
      streets.add(house.street);
      byStatus[house.status] += 1;
      byTechnology[house.technology ?? "none"] += 1;
      sectorStats.houses += 1;
      sectorStats[house.status] += 1;
      if (house.promo) promo += 1;
      if (house.eta) etas.push(house.eta);
    }
  }
  etas.sort();

  return {
    districts: data.districts.length,
    quarters,
    streets: streets.size,
    houses: allHouses.length,
    byStatus,
    byTechnology,
    bySector,
    promo,
    etaMin: etas[0] ?? null,
    etaMax: etas[etas.length - 1] ?? null,
  };
}

function formatBytes(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} МБ`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${bytes} Б`;
}

function writeOutput(json) {
  assert.equal(path.dirname(OUT_JSON), DATA_DIR);
  assert.equal(path.dirname(OUT_GZ), DATA_DIR);
  const raw = Buffer.from(json, "utf8");
  if (raw.length > MAX_INLINE_BYTES) {
    const gzip = gzipSync(raw, { level: 9 });
    writeFileSync(OUT_GZ, gzip);
    rmSync(OUT_JSON, { force: true });
    return { path: OUT_GZ, rawBytes: raw.length, fileBytes: gzip.length, gzip: true };
  }
  writeFileSync(OUT_JSON, raw);
  rmSync(OUT_GZ, { force: true });
  return { path: OUT_JSON, rawBytes: raw.length, fileBytes: raw.length, gzip: false };
}

function parseArgs(argv) {
  let seed = DEFAULT_SEED;
  let full = true;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--seed" || arg.startsWith("--seed=")) {
      const raw = arg === "--seed" ? argv[(i += 1)] : arg.slice("--seed=".length);
      assert.ok(raw !== undefined && raw !== "", "для --seed нужно число");
      assert.match(raw, /^\d+$/, `seed должен быть неотрицательным целым: ${raw}`);
      seed = Number(raw);
      assert.ok(Number.isSafeInteger(seed), `seed вне безопасного диапазона: ${raw}`);
    } else if (arg === "--full") {
      full = true;
    } else if (arg === "--help" || arg === "-h") {
      console.log("Usage: node scripts/make-coverage.mjs [--seed N] [--full]");
      console.log(`  --seed N   seed PRNG (по умолчанию ${DEFAULT_SEED})`);
      console.log("  --full     полное покрытие по всем улицам (режим по умолчанию)");
      process.exit(0);
    } else {
      throw new Error(`неизвестный аргумент: ${arg}`);
    }
  }
  return { seed, full };
}

function main() {
  const startedAt = process.hrtime.bigint();
  const { seed, full } = parseArgs(process.argv.slice(2));
  assert.equal(full, true, "режим full обязателен: выборка больше не поддерживается");

  const streetsByDistrict = loadStreetSource();
  const data = buildCoverage(seed, streetsByDistrict);
  validateCoverage(data, streetsByDistrict);
  const summary = summarize(data);
  const json = `${JSON.stringify(data, null, 2)}\n`;
  const written = writeOutput(json);
  const sha256 = createHash("sha256").update(readFileSync(written.path)).digest("hex");
  const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1e6;

  const displayPath = path.relative(process.cwd(), written.path) || written.path;
  console.log(`Режим: full, seed: ${seed}`);
  console.log(
    `Файл: ${displayPath} — ${formatBytes(written.fileBytes)} (${written.fileBytes} байт)`,
  );
  console.log(
    `JSON до сжатия: ${formatBytes(written.rawBytes)} (${written.rawBytes} байт)` +
      (written.gzip ? ", записан gzip" : ", записан обычный JSON"),
  );
  console.log(
    `Районов: ${summary.districts}, кварталов: ${summary.quarters}, ` +
      `улиц: ${summary.streets}, домов: ${summary.houses}`,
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
  console.log(
    `Промо ${PROMO_CODE}: ${summary.promo}; ETA: ${summary.etaMin}..${summary.etaMax}`,
  );
  console.log(`SHA-256: ${sha256}`);
  console.log(`Время генерации: ${(elapsedMs / 1000).toFixed(1)} с`);
}

try {
  main();
} catch (error) {
  console.error(`Ошибка: ${error.message}`);
  process.exitCode = 1;
}
