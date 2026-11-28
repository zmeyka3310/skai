/**
 * Router database from the OpenWrt Table of Hardware CSV (3159 devices).
 *
 * The CSV has Brand, Model, Version, CPU, Cores, MHz, Flash, RAM, 2.4/5/6 GHz bands and links.
 * It says nothing about Ethernet port speed, so port verdicts stay a small curated map; the CSV
 * answers "is this a real model, what revision, what Wi-Fi, how much RAM/CPU".
 */
import { readFile } from "node:fs/promises";

let routers = [];

/** Curated port speeds for models we actually see in the demo. */
const PORTS_MBPS = [
  [/archer c6\b|archer c6u|ec220|ec220-g5/, 100],
  [/keenetic giga|kn-1010|rt-ax53u|rt-ax58u/, 1000],
  [/skynet/, 1000],
];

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

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (char !== "\r") {
      field += char;
    }
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const firstOf = (value) => {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter(Boolean).join(", ") : String(parsed);
  } catch {
    return value === "-" || value === "" ? "" : value;
  }
};

export async function loadRouters(file) {
  const rows = parseCsv(await readFile(file, "utf8"));
  const [header, ...body] = rows;
  const column = Object.fromEntries(header.map((name, index) => [name, index]));
  routers = body
    .filter((row) => row[column.Model])
    .map((row) => ({
      brand: row[column.Brand] ?? "",
      model: row[column.Model] ?? "",
      version: firstOf(row[column.Version]),
      cpu: row[column.CPU] ?? "",
      cores: row[column.Cores] ?? "",
      mhz: row[column.MHz] ?? "",
      flash: firstOf(row[column.Flash]),
      ram: firstOf(row[column.RAM]),
      band24: row[column["2.4 GHz"]] ?? "",
      band5: row[column["5.0 GHz"]] ?? "",
      band6: row[column["6.0 GHz"]] ?? "",
      page: row[column.Page] ?? "",
      key: norm(`${row[column.Brand]} ${row[column.Model]}`),
    }));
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
  // "Archer C6" -> key "tp link archer c6u v1": try the first meaningful tokens.
  const tokens = needle.split(" ").filter((token) => token.length > 2);
  if (tokens.length >= 2) {
    const loose = routers.find((item) => tokens.every((token) => item.key.includes(token)));
    if (loose) return loose;
  }
  return null;
}

function portsFor(name) {
  const value = norm(name);
  for (const [pattern, mbps] of PORTS_MBPS) if (pattern.test(value)) return mbps;
  return null;
}

export function verdictFor({ model, tariff_id, tariffs }) {
  const found = findRouter(model);
  if (!found) {
    return { model, verdict: "unknown", reason: "модель не найдена в базе OpenWrt", skynet_router: SKYNET_ROUTER };
  }
  const tariff = tariffs.find((item) => item.id === tariff_id);
  const ports = portsFor(`${found.brand} ${found.model}`) ?? portsFor(model);
  const bands = [found.band24, found.band5, found.band6].filter(Boolean).join(", ");
  const wifi = found.band6 ? "Wi-Fi 6" : found.band5 ? "Wi-Fi 5" : "Wi-Fi 4";
  const base = {
    model: `${found.brand} ${found.model}`.trim(),
    version: found.version || null,
    cpu: found.cpu || null,
    ram_mb: found.ram || null,
    bands,
    wifi,
    ports_mbps: ports,
    openwrt: Boolean(found.page),
    tariff_id: tariff?.id ?? null,
    skynet_router: SKYNET_ROUTER,
  };
  if (tariff && ports && tariff.mbps > ports) {
    return { ...base, verdict: "limited", reason: `порты ${ports} Мбит ограничат тариф ${tariff.mbps} Мбит` };
  }
  if (tariff && !ports) {
    return { ...base, verdict: "ok", reason: "модель есть в базе, но скорость портов нужно уточнить у пользователя" };
  }
  return { ...base, verdict: "ok", reason: null };
}
