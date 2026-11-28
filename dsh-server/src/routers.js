/**
 * Router database from the OpenWrt ToH performance dump (`data/toh.json`).
 *
 * Unlike the plain ToH CSV it also carries Ethernet port classes (100M, 1G, 2.5G, 5G, 10G),
 * SFP ports and the Wi-Fi standards per band — exactly what a tariff compatibility verdict needs.
 */
import { readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";

let routers = [];

export const SKYNET_ROUTER = {
  model: "Роутер SkyNet",
  ports_mbps: 1000,
  wifi: "Wi-Fi 6",
  verdict: "ok",
  reason: null,
  skynet: true,
};

const norm = (value) =>
  String(value ?? "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^a-zа-я0-9]+/gi, " ")
    .trim();

const PORT_CLASSES = [
  ["ethernet100mports", 100],
  ["ethernet1gports", 1000],
  ["ethernet2_5gports", 2500],
  ["ethernet5gports", 5000],
  ["ethernet10gports", 10000],
];

const count = (value) => {
  const parsed = Number.parseInt(String(value ?? "").trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

const bandsOf = (row, idx) => ({
  band24: String(row[idx.get("wlan24ghz")] ?? "").trim(),
  band5: String(row[idx.get("wlan50ghz")] ?? "").trim(),
  band6: String(row[idx.get("wlan60ghz")] ?? "").trim(),
  band60: String(row[idx.get("wlan600ghz")] ?? "").trim(),
});

function wifiOf(bands) {
  const all = `${bands.band24} ${bands.band5} ${bands.band6}`;
  if (/\bax\b|be\b/.test(all) && bands.band6 && bands.band6 !== "-") return { generation: "Wi-Fi 6E", peak: 2400 };
  if (/\bax\b|be\b/.test(all)) return { generation: "Wi-Fi 6", peak: 1200 };
  if (/\bac\b/.test(all)) return { generation: "Wi-Fi 5", peak: 867 };
  if (/\bn\b/.test(all)) return { generation: "Wi-Fi 4", peak: 300 };
  return { generation: null, peak: null };
}

export async function loadRouters(file) {
  const raw = await readFile(file);
  const text = file.endsWith(".gz") ? gunzipSync(raw).toString("utf8") : raw.toString("utf8");
  const dump = JSON.parse(text);
  const idx = new Map(dump.columns.map((name, position) => [name, position]));
  routers = dump.entries
    .map((row) => {
      const model = String(row[idx.get("model")] ?? "").trim();
      if (!model) return null;
      const brand = String(row[idx.get("brand")] ?? "").trim();
      const bands = bandsOf(row, idx);
      const wifi = wifiOf(bands);
      const ports = {};
      let maxPort = 0;
      let total = 0;
      for (const [column, mbps] of PORT_CLASSES) {
        const n = count(row[idx.get(column)]);
        if (n > 0) {
          ports[mbps] = n;
          total += n;
          maxPort = Math.max(maxPort, mbps);
        }
      }
      return {
        brand,
        model,
        version: String(row[idx.get("version")] ?? "").trim(),
        cpu: String(row[idx.get("cpu")] ?? "").trim(),
        cores: String(row[idx.get("cpucores")] ?? "").trim(),
        mhz: String(row[idx.get("cpumhz")] ?? "").trim(),
        ram: String(row[idx.get("rammb")] ?? "").trim(),
        flash: String(row[idx.get("flashmb")] ?? "").trim(),
        switch: String(row[idx.get("switch")] ?? "").trim(),
        bands,
        wifi_generation: wifi.generation,
        wifi_peak_mbps: wifi.peak,
        ports,
        port_count: total,
        max_port_mbps: maxPort,
        page: String(row[idx.get("devicepage")] ?? "").trim(),
        key: norm(`${brand} ${model}`),
      };
    })
    .filter(Boolean);
  return routers.length;
}

export function routerCount() {
  return routers.length;
}

export function findRouter(query) {
  const needle = norm(query);
  if (!needle) return null;
  const exact = routers.find((item) => item.key === needle);
  if (exact) return exact;
  const suffix = routers.find((item) => item.key.endsWith(` ${needle}`));
  if (suffix) return suffix;
  const includes = routers.find((item) => item.key.includes(needle));
  if (includes) return includes;
  const tokens = needle.split(" ").filter((token) => token.length > 2);
  if (tokens.length >= 2) {
    const loose = routers.find((item) => tokens.every((token) => item.key.includes(token)));
    if (loose) return loose;
  }
  return null;
}

const portSummary = (ports) => {
  const names = { 100: "100 Мбит", 1000: "1 Гбит", 2500: "2,5 Гбит", 5000: "5 Гбит", 10000: "10 Гбит" };
  return Object.entries(ports)
    .sort((a, b) => Number(b[0]) - Number(a[0]))
    .map(([mbps, n]) => `${n}×${names[mbps]}`)
    .join(", ");
};

export function verdictFor({ model, tariff_id, tariffs }) {
  const found = findRouter(model);
  if (!found) {
    return { model, verdict: "unknown", reason: "модель не найдена в базе OpenWrt", skynet_router: SKYNET_ROUTER };
  }
  const tariff = tariffs.find((item) => item.id === tariff_id);
  const base = {
    model: `${found.brand} ${found.model}`.trim(),
    version: found.version || null,
    cpu: found.cpu || null,
    ram_mb: found.ram || null,
    switch: found.switch || null,
    bands: found.bands,
    wifi: found.wifi_generation,
    wifi_peak_mbps: found.wifi_peak_mbps,
    wifi_peak_is_estimate: found.wifi_peak_mbps !== null,
    ports: found.ports,
    ports_summary: portSummary(found.ports),
    max_port_mbps: found.max_port_mbps || null,
    openwrt: Boolean(found.page),
    tariff_id: tariff?.id ?? null,
    skynet_router: SKYNET_ROUTER,
  };
  if (!found.max_port_mbps) {
    return { ...base, verdict: "unknown", reason: "в базе нет скорости Ethernet-портов для этой модели" };
  }
  if (tariff && tariff.mbps > found.max_port_mbps) {
    return {
      ...base,
      verdict: "limited",
      reason: `порты до ${found.max_port_mbps} Мбит ограничат тариф ${tariff.mbps} Мбит`,
    };
  }
  const wifiCapped = tariff && found.wifi_peak_mbps && tariff.mbps > found.wifi_peak_mbps;
  return {
    ...base,
    verdict: "ok",
    reason: wifiCapped ? `порты подходят, но Wi-Fi класса ${found.wifi_generation} ограничит скорость около ${found.wifi_peak_mbps} Мбит` : null,
  };
}
