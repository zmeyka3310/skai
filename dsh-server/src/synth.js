/** Deterministic synthetic SkyNet domain for the demo; unknown addresses are labelled by the decider. */
import { closeSync, fsyncSync, openSync, writeFileSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

const streetLabel = (street) =>
  String(street)
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[.,]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const streetNorm = (street) =>
  streetLabel(street)
    .replace(/(^|\s)(проспект|пр-т|пр)(?=\s|$)/gu, "$1пр")
    .replace(/(^|\s)(улица|ул)(?=\s|$)/gu, "$1ул");

const key = (street, house) => `${streetNorm(street)}|${String(house).trim().toLowerCase()}`;
export const buildingKey = key;

const TYPE_WORDS = /(^|\s)(проспект|пр|улица|ул|переулок|пер|бульвар|б-р|набережная|наб|площадь|пл|шоссе|ш)(?=\s|$)/gu;
const streetCore = (street) => streetNorm(street).replace(TYPE_WORDS, " ").replace(/\s+/g, " ").trim();
const streetTypes = value => (value.match(TYPE_WORDS) ?? []).map(word => word.trim()).join(' ');

/** Tolerant address match: "Невский 28" and "Невский проспект, 28" are the same house. */
// With the full city there are 100k+ houses: bucket by house number so a lookup stays O(1)-ish.
let byNumber = new Map();
let byStreet = new Map();
let streetDistricts = new Map();
let ambiguous = new Map(); // street|house seen in several districts (same name, different area)
const reindex = () => {
  byNumber = new Map();
  byStreet = new Map();
  for (const [houseKey, entry] of HOUSES) {
    const number = houseNumber(entry.house);
    const bucket = byNumber.get(number) ?? [];
    bucket.push([houseKey, entry]);
    byNumber.set(number, bucket);
    const name = streetNorm(entry.street);
    let street = byStreet.get(name);
    if (!street) {
      street = { labels: new Set(), core: streetCore(name), types: streetTypes(name), houses: new Map() };
      byStreet.set(name, street);
    }
    street.labels.add(streetLabel(entry.street));
    street.houses.set(number, houseKey);
  }
};

const houseNumber = house => String(house).trim().toLowerCase();
const houseMatches = (street, house) => {
  const core = streetCore(street);
  const requestedType = streetTypes(streetNorm(street));
  return (byNumber.get(houseNumber(house)) ?? []).filter(([, entry]) => streetCore(entry.street) === core && (!requestedType || requestedType === streetTypes(streetNorm(entry.street))));
};

const findHouse = (street, house) => {
  const matches = houseMatches(street, house);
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
reindex();

/** Load the generated city coverage (districts -> quarters -> houses) on top of the demo set. */
export async function loadCoverage(file) {
  const { readFile } = await import("node:fs/promises");
  const raw = await readFile(file);
  const text = file.endsWith(".gz") ? (await import("node:zlib")).gunzipSync(raw).toString("utf8") : raw.toString("utf8");
  const parsed = JSON.parse(text);
  const merged = new Map(HOUSES);
  ambiguous = new Map();
  for (const district of parsed.districts ?? []) {
    for (const quarter of district.quarters ?? []) {
      for (const house of quarter.houses ?? []) {
        const houseKey = key(house.street, house.house);
        const previous = merged.get(houseKey);
        // The few curated demo houses (Невский 28 и др.) win over generated coverage: the demo
        // scenarios and the admin staged signal depend on their exact status.
        if (previous && !previous.district) continue;
        if (previous && previous.district !== district.name) {
          const bucket = ambiguous.get(houseKey) ?? [];
          bucket.push(previous.district, district.name);
          ambiguous.set(houseKey, [...new Set(bucket)]);
        }
        merged.set(houseKey, {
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
  reindex();
  streetDistricts = new Map();
  for (const entry of HOUSES.values()) {
    if (!entry.district) continue;
    streetDistricts.set(streetCore(entry.street), {
      district: entry.district,
      quarter: entry.quarter ?? null,
      ring: entry.ring ?? null,
      distance_km: entry.distance_km ?? null,
    });
  }
  return HOUSES.size;
}
export const isKnownBuildingKey = value => HOUSES.has(value);
export const deskBuildings = () => HOUSE_LIST.map(({ street, house }) => ({ street, house, address_key: key(street, house) }));

export function deskBuilding(addressKey) {
  const entry = HOUSES.get(addressKey);
  return entry ? { street: entry.street, house: entry.house, district: entry.district ?? entry.area ?? null } : null;
}

export function searchDeskBuildings(street, house) {
  const label = streetLabel(street), name = streetNorm(street), core = streetCore(name), types = streetTypes(name);
  const number = house ? houseNumber(house) : null;
  const limit = 20;
  const groups = [[], [], []];
  for (const [candidate, entry] of byStreet) {
    if (number && !entry.houses.has(number)) continue;
    const coreMatch = core && (!types || entry.types === types);
    const rank = candidate === name ? 0 : coreMatch && entry.core === core ? 1
      : candidate.startsWith(name) || [...entry.labels].some(value => value.startsWith(label)) || (coreMatch && entry.core.startsWith(core)) ? 2 : -1;
    if (rank >= 0) groups[rank].push(number ? [entry.houses.get(number)] : entry.houses.values());
  }
  const buildings = [];
  for (const matches of groups) for (const keys of matches) for (const address_key of keys) {
    if (buildings.length === limit) return { buildings, truncated: true };
    buildings.push({ address_key, ...deskBuilding(address_key) });
  }
  return { buildings, truncated: false };
}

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
  return from <= now && (outage.until === null || now < until);
};

export function activeOutage(addressKey, now = Date.now()) {
  const row = outages.find((outage) => outage.address_key === addressKey && isActive(outage, now));
  if (!row) return null;
  const { report_ids, id, ...facts } = row;
  return facts;
}

export function deskOutages(now = Date.now()) {
  return outages.map((outage) => ({ ...outage, active: isActive(outage, now) }));
}

export function listOutages(now = Date.now()) {
  return deskOutages(now).map(({ report_ids, id, ...facts }) => facts);
}

export async function loadOutages(file) {
  const { readFile } = await import("node:fs/promises");
  try {
    const parsed = JSON.parse(await readFile(file, "utf8"));
    if (!Array.isArray(parsed)) throw new Error('Invalid outage snapshot');
    outages = parsed.flatMap(row => {
      const building = HOUSES.get(row?.address_key);
      const from = Date.parse(row?.from), until = Date.parse(row?.until);
      if (!building || typeof row.from !== 'string' || !Number.isFinite(from) || !(row.until === null || (typeof row.until === 'string' && until >= from))) return [];
      const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
      const validReportId = r => typeof r === 'string' && r.startsWith('inc_') && uuid.test(r.slice(4));
      if (row.until === null && !(typeof row.id === 'string' && uuid.test(row.id) && row.eta_known === false && Array.isArray(row.report_ids) && row.report_ids.every(validReportId))) return [];
      const id = uuid.test(row.id) || /^legacy_[0-9a-f]{64}$/.test(row.id) ? row.id : `legacy_${createHash('sha256').update(JSON.stringify([row.address_key, row.from])).digest('hex')}`;
      const { report_ids, ...fields } = row;
      return [{ ...fields, id, ...(Array.isArray(report_ids) ? { report_ids: report_ids.filter(validReportId) } : {}),
        street: building.street, house: building.house, from: new Date(from).toISOString(), until: row.until === null ? null : new Date(until).toISOString() }];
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
  // Ops replaces its own windows. A window linked to a staff report must keep
  // its identity/history; reject a conflicting write instead of publishing both.
  if (outages.some(row => row.address_key === addressKey && row.report_ids && (row.until === null ||
    (Date.parse(from) < Date.parse(row.until) && Date.parse(row.from) < Date.parse(until))))) return null;
  const outage = {
    id: randomUUID(),
    address_key: addressKey,
    street: found.entry.street,
    house: found.entry.house,
    from: new Date(from).toISOString(),
    until: new Date(until).toISOString(),
    scope: scope ?? "весь дом",
    services: services ?? ["интернет"],
    eta_known: true,
  };
  commitOutages(file, [...outages.filter((item) => item.report_ids || item.address_key !== addressKey), outage]);
  return outage;
}

export function clearOutage(file, address_key) {
  const before = outages.length;
  commitOutages(file, outages.filter(item => item.report_ids || (address_key && item.address_key !== address_key)));
  return before - outages.length;
}

// Sync read/modify/commit under the single-writer lock. No pending promotion can
// be lost between committing an incident and marking its source report promoted.
export function changeIncident(file, { action, address_key, report_id, id }, now = Date.now()) {
  const at = new Date(now).toISOString();
  if (action === 'finish') {
    const row = outages.find(o => o.id === id);
    if (!row) return { code: 404 };
    if (!isActive(row, now)) return { code: 409 };
    commitOutages(file, outages.map(o => o === row ? { ...row, until: at, eta_known: false, report_ids: row.report_ids ?? [] } : o));
    return { code: 200, id };
  }
  const linked = report_id && outages.find(row => row.report_ids?.includes(report_id));
  if (linked) return { code: 200, id: linked.id };
  const building = HOUSES.get(address_key);
  if (!building) return { code: 400 };
  const active = outages.find(o => o.address_key === address_key && isActive(o, now));
  if (active && !report_id) return { code: 409 };
  const incident = { ...(active ?? { id: randomUUID(), address_key, street: building.street, house: building.house,
    from: at, services: ['интернет'], scope: 'весь дом', until: null, eta_known: false }),
    report_ids: [...(active?.report_ids ?? []), ...(report_id ? [report_id] : [])] };
  commitOutages(file, [incident, ...outages.filter(o => o !== active)]);
  return { code: active ? 200 : 201, id: incident.id };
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
  if (!houseInfo) {
    const area = streetDistricts.get(streetCore(street));
    if (area) {
      // The exact house is unknown, but the street belongs to a district: answer at district level.
      const stats = districtStats().find((item) => item.district === area.district);
      return {
        known: false,
        address_ref: null,
        street,
        house,
        apartment: apartment ?? null,
        district: area.district,
        quarter: area.quarter,
        district_known: true,
        district_coverage: stats ?? null,
        hint: "точный дом не найден в базе; известен район — можно ответить по району",
      };
    }
    return { known: false, address_ref: null, street, house, apartment: apartment ?? null };
  }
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
/** Aggregate coverage per district: counts, technologies, in-progress share. */
export function districtStats() {
  const buckets = new Map();
  for (const entry of HOUSES.values()) {
    if (!entry.district) continue;
    const bucket = buckets.get(entry.district) ?? {
      district: entry.district,
      ring: entry.ring ?? null,
      distance_km: entry.distance_km ?? null,
      houses: 0,
      connected: 0,
      in_progress: 0,
      none: 0,
      fiber: 0,
      twisted: 0,
    };
    bucket.houses += 1;
    if (entry.status === "connected") bucket.connected += 1;
    if (entry.status === "in_progress") bucket.in_progress += 1;
    if (entry.status === "none") bucket.none += 1;
    if (entry.technology === "fiber") bucket.fiber += 1;
    if (entry.technology === "twisted") bucket.twisted += 1;
    buckets.set(entry.district, bucket);
  }
  return [...buckets.values()].map((bucket) => ({
    ...bucket,
    connected_share: bucket.houses ? Math.round((bucket.connected / bucket.houses) * 100) / 100 : 0,
    in_progress_share: bucket.houses ? Math.round((bucket.in_progress / bucket.houses) * 100) / 100 : 0,
  }));
}


export function coverageQuality() {
  return { ambiguous_addresses: ambiguous.size };
}


/** External services: their own outages and blocks are not the provider's fault. */
let services = [];

export async function loadServices(file) {
  const { readFile } = await import("node:fs/promises");
  try {
    services = JSON.parse(await readFile(file, "utf8")).services ?? [];
  } catch {
    services = [];
  }
}

export function serviceStatus(query) {
  const text = String(query ?? "").toLowerCase();
  return services.find((service) => service.aliases.some((alias) => text.includes(alias))) ?? null;
}

export function listServices() {
  return services;
}
