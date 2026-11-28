/**
 * Neighbour signals: several calls from one house are evidence of a potential outage.
 *
 * A signal is recorded when a voice call that describes a problem looks up an address with an
 * apartment. Distinct apartments are counted inside a window; once the count reaches the
 * threshold the house is flagged once and the flag goes to the SkyNet outbox.
 */
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const WINDOW_MS = Number(process.env.SIGNAL_WINDOW_HOURS ?? 24) * 60 * 60 * 1000;
const THRESHOLD = Number(process.env.SIGNAL_APARTMENTS ?? 3);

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

export async function loadSignals(file) {
  try {
    const parsed = JSON.parse(await readFile(file, "utf8"));
    for (const item of parsed.houses ?? []) {
      houses.set(item.address_key, {
        street: item.street,
        house: item.house,
        apartments: new Map((item.apartments ?? []).map((flat) => [flat, Date.now()])),
        flaggedAt: item.flagged_at ? Date.parse(item.flagged_at) : null,
      });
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
