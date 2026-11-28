/** Deterministic synthetic SkyNet domain for the demo; unknown addresses are labelled by the decider. */
import { closeSync, fsyncSync, openSync, writeFileSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';

const streetNorm = (street) =>
  String(street)
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[.,]/g, " ")
    .replace(/(^|\s)(проспект|пр-т|пр)(?=\s|$)/gu, "$1пр")
    .replace(/(^|\s)(улица|ул)(?=\s|$)/gu, "$1ул")
    .replace(/\s+/g, " ")
    .trim();

const key = (street, house) => `${streetNorm(street)}|${String(house).trim().toLowerCase()}`;
export const buildingKey = key;

const TYPE_WORDS = /(^|\s)(проспект|пр|улица|ул|переулок|пер|бульвар|б-р|набережная|наб|площадь|пл|шоссе|ш)(?=\s|$)/gu;
const streetCore = (street) => streetNorm(street).replace(TYPE_WORDS, " ").replace(/\s+/g, " ").trim();

/** Tolerant address match: "Невский 28" and "Невский проспект, 28" are the same house. */
const findHouse = (street, house) => {
  const number = String(house).trim().toLowerCase();
  const core = streetCore(street);
  const types = value => (streetNorm(value).match(TYPE_WORDS) ?? []).map(word => word.trim()).join(' ');
  const requestedType = types(street);
  const matches = [...HOUSES].filter(([, entry]) => entry.house.toLowerCase() === number && streetCore(entry.street) === core && (!requestedType || requestedType === types(entry.street)));
  return matches.length === 1 ? { key: matches[0][0], entry: matches[0][1] } : null;
};

const HOUSE_LIST = [
  { street: "Невский проспект", house: "28", area: "Центральный", status: "connected", technology: "fiber", max_mbps: 1000, eta: null },
  { street: "Лиговский проспект", house: "100", area: "Центральный", status: "connected", technology: "twisted", max_mbps: 100, eta: null },
  { street: "улица Ленина", house: "5", area: "Петроградский", status: "in_progress", technology: "fiber", max_mbps: 1000, eta: "2026-12-20" },
  { street: "Садовая улица", house: "12", area: "Адмиралтейский", status: "none", technology: null, max_mbps: null, eta: null },
  { street: "улица Рубинштейна", house: "7", area: "Центральный", status: "out_of_coverage", technology: null, max_mbps: null, eta: null },
];
import { SKYNET_ROUTER, verdictFor } from "./routers.js";

let HOUSES = new Map(HOUSE_LIST.map((house) => [key(house.street, house.house), house]));

/** Load the generated city coverage (districts -> quarters -> houses) on top of the demo set. */
export async function loadCoverage(file) {
  const { readFile } = await import("node:fs/promises");
  const parsed = JSON.parse(await readFile(file, "utf8"));
  const merged = new Map(HOUSES);
  for (const district of parsed.districts ?? []) {
    for (const quarter of district.quarters ?? []) {
      for (const house of quarter.houses ?? []) {
        merged.set(key(house.street, house.house), {
          street: house.street,
          house: String(house.house),
          district: district.name,
          quarter: quarter.name,
          ring: district.ring,
          distance_km: district.distance_km,
          status: house.status,
          technology: house.technology,
          max_mbps: house.max_mbps,
          eta: house.eta,
          promo: house.promo ?? null,
        });
      }
    }
  }
  HOUSES = merged;
  return HOUSES.size;
}
export const isKnownBuildingKey = value => HOUSES.has(value);
export const deskBuildings = () => HOUSE_LIST.map(({ street, house }) => ({ street, house, address_key: key(street, house) }));

const TARIFFS = [
  { id: "start-200", name: "Старт", mbps: 200, technology: "fiber", price: 450, promo: { price: 350, months: 3, scope: [key("Невский проспект", "28")] } },
  { id: "home-500", name: "Дом", mbps: 500, technology: "fiber", price: 650, promo: null },
  { id: "gigabit-1000", name: "Гигабит", mbps: 1000, technology: "fiber", price: 950, promo: null },
  { id: "legacy-100", name: "Легаси", mbps: 100, technology: "twisted", price: 390, promo: null },
];



// Outages are demo data with an explicit window. Only a window that covers "now" is reported:
// a finished outage must not come back as an invented story about "yesterday's works".
let outages = [];

const isActive = (outage, now = Date.now()) => {
  const from = Date.parse(outage.from);
  const until = Date.parse(outage.until);
  return Number.isFinite(from) && Number.isFinite(until) && from <= now && now < until;
};

export function activeOutage(addressKey, now = Date.now()) {
  return outages.find((outage) => outage.address_key === addressKey && isActive(outage, now)) ?? null;
}

export function listOutages(now = Date.now()) {
  return outages.map((outage) => ({ ...outage, active: isActive(outage, now) }));
}

export async function loadOutages(file) {
  const { readFile } = await import("node:fs/promises");
  try {
    const parsed = JSON.parse(await readFile(file, "utf8"));
    if (!Array.isArray(parsed)) throw new Error('Invalid outage snapshot');
    outages = parsed.flatMap(row => {
      const building = HOUSES.get(row?.address_key);
      if (!building || typeof row.from !== 'string' || typeof row.until !== 'string' || !(Date.parse(row.from) < Date.parse(row.until))) return [];
      return [{ ...row, street: building.street, house: building.house, from: new Date(row.from).toISOString(), until: new Date(row.until).toISOString() }];
    });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    outages = [];
  }
}

// One small snapshot, one DSH writer. Commit before publishing the new facts in memory.
function commitOutages(file, next) {
  writeFileSync(`${file}.tmp`, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600, flush: true });
  renameSync(`${file}.tmp`, file);
  const directory = openSync(dirname(file), 'r');
  try { fsyncSync(directory); } finally { closeSync(directory); }
  outages = next;
}

export function setOutage(file, { street, house, from, until, scope, services }) {
  const found = findHouse(street, house);
  if (!found || !(Date.parse(from) < Date.parse(until))) return null;
  const addressKey = found.key;
  const outage = {
    address_key: addressKey,
    street: found.entry.street,
    house: found.entry.house,
    from: new Date(from).toISOString(),
    until: new Date(until).toISOString(),
    scope: scope ?? "весь дом",
    services: services ?? ["интернет"],
    eta_known: true,
  };
  commitOutages(file, [...outages.filter((item) => item.address_key !== addressKey), outage]);
  return outage;
}

export function clearOutage(file, address_key) {
  const before = outages.length;
  commitOutages(file, address_key ? outages.filter((item) => item.address_key !== address_key) : []);
  return before - outages.length;
}

const ref = (street, house) => `addr_${Buffer.from(key(street, house)).toString("base64url")}`;
const byRef = (addressRef) => [...HOUSES.entries()].find(([k]) => ref(...k.split("|")) === addressRef);
export function uniqueBuildingKey(addressRef) {
  const matches = [...HOUSES.keys()].filter(k => ref(...k.split("|")) === addressRef);
  return matches.length === 1 ? matches[0] : null;
}

export function lookupAddress({ street, house, apartment }) {
  const found = findHouse(street, house);
  const k = found?.key ?? key(street, house);
  const houseInfo = found?.entry;
  const outage = houseInfo ? activeOutage(k) : null;
  if (!houseInfo) return { known: false, address_ref: null, street, house, apartment: apartment ?? null };
  const tariffs = TARIFFS.filter((t) => houseInfo.status === "connected" && t.technology === houseInfo.technology && t.mbps <= houseInfo.max_mbps);
  return {
    known: true,
    address_ref: ref(houseInfo.street, houseInfo.house),
    ...houseInfo,
    apartment: apartment ?? null,
    skynet_router: SKYNET_ROUTER,
    tariffs_available: tariffs.map((t) => t.id),
    promo_house: Boolean(TARIFFS.find((t) => t.promo?.scope?.includes(k))),
    outage,
  };
}

export function listTariffs({ address_ref }) {
  const found = byRef(address_ref);
  if (!found) return { error: "unknown_address_ref" };
  const [, houseInfo] = found;
  return {
    address_ref,
    house_status: houseInfo.status,
    technology: houseInfo.technology,
    tariffs: TARIFFS.map((tariff) => {
      if (houseInfo.status === "none") return { ...tariff, available: false, reason: "дом не подключён — нужна заявка на подключение" };
      if (houseInfo.status === "in_progress") return { ...tariff, available: false, reason: `подключение ведётся, ETA ${houseInfo.eta}` };
      if (houseInfo.status === "out_of_coverage") return { ...tariff, available: false, reason: "адрес вне покрытия" };
      if (tariff.technology !== houseInfo.technology) return { ...tariff, available: false, reason: `нужна ${tariff.technology}, в доме ${houseInfo.technology}` };
      if (tariff.mbps > houseInfo.max_mbps) return { ...tariff, available: false, reason: `дом не поддерживает ${tariff.mbps} Мбит` };
      const promoOk = tariff.promo?.scope?.includes(key(houseInfo.street, houseInfo.house));
      return { ...tariff, available: true, price_after_promo: promoOk ? tariff.price : tariff.price, promo_applies: Boolean(promoOk), reason: null };
    }),
  };
}

export function routerVerdict({ model, tariff_id }) {
  return verdictFor({ model, tariff_id, tariffs: TARIFFS });
}


export function billing() {
  return {
    links: [
      { title: "Баланс и платежи", url: "https://lk.skynet.example/balance" },
      { title: "Детализация", url: "https://lk.skynet.example/details" },
      { title: "Квитанции", url: "https://lk.skynet.example/receipts" },
    ],
  };
}
