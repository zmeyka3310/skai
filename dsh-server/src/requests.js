import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { listTariffs, lookupAddress, uniqueBuildingKey } from './synth.js';

const text = (value, max) => typeof value === 'string' && value.trim().length <= max && !/[\x00-\x1f]/u.test(value) ? value.trim() : '';
const fail = error => ({ error });
const hours = ['10:00', '15:00'];
function calendar(now) {
  const windows = [];
  for (let day = 0; day < 7; day++) {
    const date = new Date(now + 3 * 3600000 + day * 86400000).toISOString().slice(0, 10);
    for (const from of hours) {
      const id = `${date}T${from}`;
      if (Date.parse(`${id}:00+03:00`) > now) windows.push({ id, date, from, to: `${Number(from.slice(0, 2)) + 2}:00` });
    }
  }
  return windows;
}

export function requestRegister(dir, clock = Date.now) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(dir, 'requests.sqlite'));
  db.exec(`PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS requests (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, owner TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      client_name TEXT NOT NULL, phone TEXT NOT NULL, street TEXT NOT NULL, house TEXT NOT NULL, apartment TEXT NOT NULL,
      tariff_id TEXT, reason TEXT, window_id TEXT UNIQUE, window_end TEXT
    );
    CREATE INDEX IF NOT EXISTS requests_recent ON requests(updated_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS requests_owner ON requests(owner, kind);`);

  function windows() {
    const slots = calendar(clock());
    const occupied = new Set(db.prepare('SELECT window_id FROM requests WHERE window_id >= ?').all(slots[0].id).map(row => row.window_id));
    return { windows: slots.filter(slot => !occupied.has(slot.id)), timezone: 'Europe/Moscow' };
  }
  function mutate(action, payload, owner, preview = false) {
    if (!owner || !payload || typeof payload !== 'object' || Array.isArray(payload)) return fail('invalid_request');
    const edit = action === 'edit', lead = action === 'lead';
    const now = clock();
    const at = new Date(now).toISOString();
    const previous = edit && db.prepare("SELECT * FROM requests WHERE id=? AND owner=? AND kind='visit'").get(text(payload.visit_id, 64), owner);
    if (edit && !previous) return fail('visit_not_found');
    if (edit && Date.parse(`${previous.window_id}:00+03:00`) <= now) return fail('visit_already_started');
    const fields = ['client_name', 'phone', 'address_ref', 'apartment', ...(lead ? ['tariff_id'] : ['window_id', 'reason'])];
    if (Object.keys(payload).some(k => !fields.includes(k) && !(edit && k === 'visit_id'))) return fail('unknown_field');
    if (edit && !fields.some(k => Object.hasOwn(payload, k))) return fail('empty_update');
    if (edit && Object.hasOwn(payload, 'address_ref') && !Object.hasOwn(payload, 'apartment')) return fail('apartment_required');
    const get = k => Object.hasOwn(payload, k) ? payload[k] : previous?.[k];
    const name = text(get('client_name'), 100), apartment = text(get('apartment'), 20);
    const rawPhone = text(get('phone'), 32);
    const phone = rawPhone.replace(/[ ()-]/g, '').replace(/^8(?=\d{10}$)/, '+7');
    if (!name) return fail('client_name_required');
    if (!/^\+?[1-9]\d{9,14}$/.test(phone)) return fail('invalid_phone');
    if (!apartment) return fail('apartment_required');
    const ref = edit && !Object.hasOwn(payload, 'address_ref') ? lookupAddress(previous).address_ref : payload.address_ref;
    const building = uniqueBuildingKey(ref);
    if (!building) return fail('unknown_address_ref');
    const [streetKey, houseKey] = building.split('|');
    const { street, house } = lookupAddress({ street: streetKey, house: houseKey });
    const tariff = lead ? text(get('tariff_id'), 64) : null;
    if (lead && !listTariffs({ address_ref: ref }).tariffs.some(t => t.id === tariff && t.available)) return fail('unavailable_tariff');
    const reason = lead ? null : text(get('reason'), 500);
    if (!lead && !reason) return fail('reason_required');
    const slot = !lead && calendar(now).find(w => w.id === get('window_id'));
    if (!lead && !slot) return fail('unknown_window');

    const kind = lead ? 'lead' : 'visit';
    const duplicate = !edit && db.prepare(`SELECT id FROM requests WHERE owner=? AND kind=? AND client_name=? AND phone=? AND street=? AND house=? AND apartment=? AND tariff_id IS ? AND reason IS ? AND window_id IS ?`).get(owner, kind, name, phone, street, house, apartment, tariff, reason, slot?.id ?? null);
    const id = previous?.id || duplicate?.id || `${kind}_${randomUUID()}`;
    if (slot && db.prepare('SELECT id FROM requests WHERE window_id=? AND id<>?').get(slot.id, id)) return fail('window_unavailable');
    if (preview) {
      const title = lead ? 'Заявка на подключение' : edit ? `Изменение визита ${id}` : 'Визит специалиста';
      const detail = lead ? `Тариф: ${tariff}` : `${reason}. Окно: ${slot.date}, ${slot.from}–${slot.to} (МСК)`;
      return { summary: `${title}: ${street}, д. ${house}, кв. ${apartment}. Клиент: ${name}, телефон ${phone}. ${detail}. Подтверждаете демозапись? Ответьте «да» или уточните детали.` };
    }
    if (!duplicate) {
      if (edit) db.prepare(`UPDATE requests SET client_name=?, phone=?, street=?, house=?, apartment=?, reason=?, window_id=?, window_end=?, updated_at=? WHERE id=?`).run(name, phone, street, house, apartment, reason, slot.id, slot.to, at, id);
      else db.prepare(`INSERT INTO requests (id,kind,owner,created_at,updated_at,client_name,phone,street,house,apartment,tariff_id,reason,window_id,window_end) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, kind, owner, at, at, name, phone, street, house, apartment, tariff, reason, slot?.id ?? null, slot?.to ?? null);
    }
    return { created: !edit && !duplicate, building, receipt: lead ? { id, status: 'created', kind: 'leads' } : { visit_id: id, status: edit ? 'updated' : 'booked', window: slot } };
  }
  return { windows, preview: (action, payload, owner) => mutate(action, payload, owner, true), close: () => db.close(), write(action, payload, owner) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = mutate(action, payload, owner);
      db.exec('COMMIT');
      return result;
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  } };
}
