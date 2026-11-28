/**
 * Neighbour signals: several calls from one house are evidence of a potential outage.
 *
 * A signal is recorded when a voice call that describes a problem looks up an address with an
 * apartment. Distinct apartments are counted inside a window; once the count reaches the
 * threshold the house is flagged once and the flag goes to the SkyNet outbox.
 */
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { buildingKey } from "./synth.js";

const WINDOW_MS = Number(process.env.SIGNAL_WINDOW_HOURS ?? 24) * 60 * 60 * 1000;
const THRESHOLD = Number(process.env.SIGNAL_APARTMENTS ?? 3);
export const signalSettings = { threshold: THRESHOLD, windowHours: WINDOW_MS / 3_600_000 };

const houses = new Map(); // address_key -> { street, house, apartments: Map<apartment, at>, flaggedAt }
const potentials = [];

const problem = /(не работает|нет интернета|не подключ|пропада|лагает|лага|сбой|авари|медленн|перезагружается|мигает)/iu;

export const looksLikeProblem = (text) => problem.test(text ?? "");

export function recordSignal({ address_key, street, house, apartment, channel, note }) {
  const at = Date.now();
  const entry = houses.get(address_key) ?? { street, house, apartments: new Map(), flaggedAt: null };
  const flat = String(apartment ?? "").trim().toLowerCase() || "unknown";
  entry.apartments.set(flat, at);
  for (const [key, when] of entry.apartments) {
    if (at - when > WINDOW_MS) entry.apartments.delete(key);
  }
  houses.set(address_key, entry);

  const recent = entry.apartments.size;
  let potential = null;
  if (recent >= THRESHOLD && !entry.flaggedAt) {
    entry.flaggedAt = at;
    potential = {
      id: `potential_${at.toString(36)}`,
      address_key,
      street,
      house,
      apartments: [...entry.apartments.keys()],
      apartment_count: recent,
      window_hours: WINDOW_MS / 3_600_000,
      threshold: THRESHOLD,
      status: "potential_outage",
      channel: channel ?? null,
      note: note ?? null,
      at: new Date(at).toISOString(),
    };
    potentials.push(potential);
  }
  return { recorded: true, apartment_count: recent, threshold: THRESHOLD, potential };
}

export function listPotentials() {
  return potentials;
}

export function listSignals() {
  return [...houses.entries()].map(([address_key, entry]) => ({
    address_key,
    street: entry.street,
    house: entry.house,
    apartments: [...entry.apartments.keys()],
    flagged_at: entry.flaggedAt ? new Date(entry.flaggedAt).toISOString() : null,
  }));
}

export function analyticsSignals(now = Date.now()) {
  return [...houses.values()].map((entry) => {
    const times = [...entry.apartments.values()];
    return { address_key: buildingKey(entry.street, entry.house), apartment_count: times.filter((at) => now - at <= WINDOW_MS).length,
      observed_at: times.length ? new Date(Math.max(...times)).toISOString() : null,
      flagged_at: entry.flaggedAt ? new Date(entry.flaggedAt).toISOString() : null };
  });
}

export async function loadSignals(file) {
  try {
    const parsed = JSON.parse(await readFile(file, "utf8"));
    for (const item of parsed.houses ?? []) {
      const key = buildingKey(item.street, item.house);
      const house = houses.get(key) ?? { street: item.street, house: item.house, apartments: new Map(), flaggedAt: null };
      for (const flat of item.apartments ?? []) house.apartments.set(flat, Date.now());
      const flag = Date.parse(item.flagged_at);
      if (Number.isFinite(flag)) house.flaggedAt = house.flaggedAt === null ? flag : Math.min(house.flaggedAt, flag);
      houses.set(key, house);
    }
    potentials.push(...(parsed.potentials ?? []));
  } catch {
    // no store yet
  }
}

export async function saveSignals(file) {
  await mkdir(dirname(file), { recursive: true });
  const housesJson = [...houses.entries()].map(([address_key, entry]) => ({
    address_key,
    street: entry.street,
    house: entry.house,
    apartments: [...entry.apartments.keys()],
    flagged_at: entry.flaggedAt ? new Date(entry.flaggedAt).toISOString() : null,
  }));
  await writeFile(file, `${JSON.stringify({ houses: housesJson, potentials }, null, 2)}\n`);
}

/** "Notify SkyNet": the demo outbox is the notification channel. */
export async function notifySkynet(file, payload) {
  await mkdir(dirname(file), { recursive: true });
  await appendFile(file, `${JSON.stringify(payload)}\n`);
}
