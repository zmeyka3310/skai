/**
 * Neighbour signals: several calls from one house are evidence of a potential outage.
 *
 * A signal is recorded when a chat or voice call that describes a problem looks up an address with an
 * apartment. Distinct apartments are counted inside a window; once the count reaches the
 * threshold the house is flagged once and the flag goes to the SkyNet outbox.
 */
import { createHmac, randomBytes } from "node:crypto";
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { buildingKey } from "./synth.js";

const WINDOW_MS = Number(process.env.SIGNAL_WINDOW_HOURS ?? 24) * 60 * 60 * 1000;
const THRESHOLD = Number(process.env.SIGNAL_APARTMENTS ?? 3);
export const signalSettings = { threshold: THRESHOLD, windowHours: WINDOW_MS / 3_600_000 };

const houses = new Map(); // address_key -> { street, house, apartments: Map<apartment, at>, flaggedAt }
const potentials = [];
let dedupKey = randomBytes(32);
let writes = Promise.resolve();

const problem = /(не работает|нет (связи|интернета)|пропал[аи]? (интернет|связь)|не груз|не подключается|пропада|лага|сбой|медленн|перезагружается|мигает)/iu;

export const looksLikeProblem = (text) => problem.test(text ?? "");

export function recordSignal({ address_key, street, house, apartment, channel }) {
  const at = Date.now();
  const entry = houses.get(address_key) ?? { street, house, apartments: new Map(), flaggedAt: null };
  const flat = createHmac("sha256", dedupKey).update(`${address_key}:${String(apartment).trim().toLowerCase()}`).digest("hex");
  for (const [key, when] of entry.apartments) {
    if (at - when >= WINDOW_MS) entry.apartments.delete(key);
  }
  if (entry.apartments.size < THRESHOLD) entry.flaggedAt = null;
  entry.apartments.set(flat, at);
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
      apartment_count: recent,
      window_hours: WINDOW_MS / 3_600_000,
      threshold: THRESHOLD,
      status: "potential_outage",
      channel: channel ?? null,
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
  return analyticsSignals();
}

export function analyticsSignals(now = Date.now()) {
  return [...houses.values()].map((entry) => {
    const times = [...entry.apartments.values()].filter((at) => now - at < WINDOW_MS);
    return { address_key: buildingKey(entry.street, entry.house), apartment_count: times.length,
      observed_at: times.length ? new Date(Math.max(...times)).toISOString() : null,
      flagged_at: times.length >= THRESHOLD && entry.flaggedAt ? new Date(entry.flaggedAt).toISOString() : null };
  }).filter(row => row.apartment_count > 0);
}

export async function loadSignals(file) {
  const keyPath = `${file}.key`;
  await mkdir(dirname(file), { recursive: true });
  try { await writeFile(keyPath, dedupKey, { mode: 0o600, flag: "wx" }); }
  catch (error) { if (error.code !== "EEXIST") throw error; }
  dedupKey = await readFile(keyPath);
  try {
    const parsed = JSON.parse(await readFile(file, "utf8"));
    for (const item of parsed.houses ?? []) {
      const key = buildingKey(item.street, item.house);
      const house = houses.get(key) ?? { street: item.street, house: item.house, apartments: new Map(), flaggedAt: null };
      for (const pair of item.observations ?? []) {
        if (Array.isArray(pair) && /^[0-9a-f]{64}$/.test(pair[0]) && Number.isFinite(pair[1]) && pair[1] <= Date.now() && Date.now() - pair[1] < WINDOW_MS) {
          house.apartments.set(pair[0], pair[1]);
        }
      }
      const flag = Date.parse(item.flagged_at);
      if (Number.isFinite(flag)) house.flaggedAt = house.flaggedAt === null ? flag : Math.min(house.flaggedAt, flag);
      houses.set(key, house);
    }
    potentials.push(...(parsed.potentials ?? []).map(({ apartments, note, ...row }) => row));
  } catch {
    // no store yet
  }
}

export function saveSignals(file) {
  writes = writes.catch(() => {}).then(async () => {
    const now = Date.now();
    const housesJson = [...houses.entries()].flatMap(([address_key, entry]) => {
      for (const [key, at] of entry.apartments) if (now - at >= WINDOW_MS) entry.apartments.delete(key);
      if (!entry.apartments.size) { houses.delete(address_key); return []; }
      return [{ address_key, street: entry.street, house: entry.house,
        observations: [...entry.apartments.entries()], flagged_at: entry.flaggedAt ? new Date(entry.flaggedAt).toISOString() : null }];
    });
    await writeFile(`${file}.tmp`, `${JSON.stringify({ houses: housesJson, potentials }, null, 2)}\n`, { mode: 0o600 });
    await rename(`${file}.tmp`, file);
  });
  return writes;
}

/** "Notify SkyNet": the demo outbox is the notification channel. */
export async function notifySkynet(file, payload) {
  await mkdir(dirname(file), { recursive: true });
  await appendFile(file, `${JSON.stringify(payload)}\n`);
}
