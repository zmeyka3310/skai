/** Deterministic synthetic SkyNet domain for the demo; unknown addresses are labelled by the decider. */

const streetNorm = (street) =>
  String(street)
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[.,]/g, " ")
    .replace(/\b(проспект|пр-т|пр)\b/g, "пр")
    .replace(/\b(улица|ул)\b/g, "ул")
    .replace(/\s+/g, " ")
    .trim();

const key = (street, house) => `${streetNorm(street)}|${String(house).trim().toLowerCase()}`;

const HOUSE_LIST = [
  { street: "Невский проспект", house: "28", area: "Центральный", status: "connected", technology: "fiber", max_mbps: 1000, eta: null },
  { street: "Лиговский проспект", house: "100", area: "Центральный", status: "connected", technology: "twisted", max_mbps: 100, eta: null },
  { street: "улица Ленина", house: "5", area: "Петроградский", status: "in_progress", technology: "fiber", max_mbps: 1000, eta: "2026-12-20" },
  { street: "Садовая улица", house: "12", area: "Адмиралтейский", status: "none", technology: null, max_mbps: null, eta: null },
  { street: "улица Рубинштейна", house: "7", area: "Центральный", status: "out_of_coverage", technology: null, max_mbps: null, eta: null },
];
const HOUSES = new Map(HOUSE_LIST.map((house) => [key(house.street, house.house), house]));

const TARIFFS = [
  { id: "start-200", name: "Старт", mbps: 200, technology: "fiber", price: 450, promo: { price: 350, months: 3, scope: [key("Невский проспект", "28")] } },
  { id: "home-500", name: "Дом", mbps: 500, technology: "fiber", price: 650, promo: null },
  { id: "gigabit-1000", name: "Гигабит", mbps: 1000, technology: "fiber", price: 950, promo: null },
  { id: "legacy-100", name: "Легаси", mbps: 100, technology: "twisted", price: 390, promo: null },
];

const ROUTERS = [
  { model: "TP-Link Archer C6", ports_mbps: 100, wifi: "Wi-Fi 5", verdict: "limited", reason: "порты 100 Мбит ограничат гигабитный тариф" },
  { model: "Keenetic Giga", ports_mbps: 1000, wifi: "Wi-Fi 6", verdict: "ok", reason: null },
  { model: "TP-Link EC220-G5", ports_mbps: 100, wifi: "Wi-Fi 5", verdict: "limited", reason: "порты 100 Мбит ограничат тариф быстрее 100 Мбит" },
  { model: "Роутер SkyNet", ports_mbps: 1000, wifi: "Wi-Fi 6", verdict: "ok", reason: null, skynet: true },
];

const OUTAGES = [{ address_key: key("Невский проспект", "28"), until: "2026-11-27T23:00:00+03:00", scope: "оптика, весь дом", eta_known: true }];

const ref = (street, house) => `addr_${Buffer.from(key(street, house)).toString("base64url").slice(0, 12)}`;
const byRef = (addressRef) => [...HOUSES.entries()].find(([k]) => ref(...k.split("|")) === addressRef);

export function lookupAddress({ street, house, apartment }) {
  const k = key(street, house);
  const houseInfo = HOUSES.get(k);
  const outage = OUTAGES.find((o) => o.address_key === k) ?? null;
  if (!houseInfo) return { known: false, address_ref: ref(street, house), street, house, apartment: apartment ?? null };
  const tariffs = TARIFFS.filter((t) => houseInfo.status === "connected" && t.technology === houseInfo.technology && t.mbps <= houseInfo.max_mbps);
  return {
    known: true,
    address_ref: ref(street, house),
    ...houseInfo,
    apartment: apartment ?? null,
    skynet_router: ROUTERS.find((r) => r.skynet),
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
  const normalized = String(model).toLowerCase();
  const known = ROUTERS.find((r) => normalized.includes(r.model.toLowerCase()) || r.model.toLowerCase().includes(normalized));
  if (!known) return { model, verdict: "unknown", reason: "модель не найдена в справочнике", skynet_router: ROUTERS.find((r) => r.skynet) };
  const tariff = TARIFFS.find((t) => t.id === tariff_id);
  if (tariff && tariff.mbps > known.ports_mbps) {
    return { ...known, verdict: "limited", reason: `порты ${known.ports_mbps} Мбит ограничат тариф ${tariff.mbps} Мбит`, skynet_router: ROUTERS.find((r) => r.skynet) };
  }
  return { ...known, tariff_id: tariff_id ?? null, skynet_router: ROUTERS.find((r) => r.skynet) };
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

const VISIT_WINDOWS = [
  { id: "w1", date: "2026-11-28", from: "10:00", to: "12:00" },
  { id: "w2", date: "2026-11-28", from: "15:00", to: "17:00" },
  { id: "w3", date: "2026-11-30", from: "12:00", to: "14:00" },
];

export function visitWindows() {
  return { windows: VISIT_WINDOWS, note: "выезд мастера по Санкт-Петербургу, окно 2 часа" };
}

export function bookVisit({ address_ref, window_id, comment }) {
  const window = VISIT_WINDOWS.find((item) => item.id === window_id);
  if (!window) return { error: "unknown_window", windows: VISIT_WINDOWS };
  return {
    visit_id: `visit_${Date.now().toString(36)}`,
    status: "booked",
    address_ref,
    window,
    comment: comment ?? null,
  };
}
