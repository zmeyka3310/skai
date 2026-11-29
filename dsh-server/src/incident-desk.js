import { randomUUID } from 'node:crypto';
import { chmod, lstat, unlink } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { deskBuilding, deskBuildings, searchDeskBuildings, uniqueBuildingKey } from './synth.js';

// Both facts and ops depend on a process-local outage snapshot. Hold an OS-backed
// SQLite lock on the state volume for the entire DSH lifetime, including startup.
export function lockOutageWriter(file) {
  const db = new DatabaseSync(file);
  try { db.exec('BEGIN EXCLUSIVE'); } catch { db.close(); throw new Error('DSH outage state already in use'); }
  return db;
}

export function incidentReports(file) {
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE IF NOT EXISTS reports (id TEXT PRIMARY KEY, at TEXT NOT NULL,
    address_key TEXT NOT NULL, symptom TEXT NOT NULL, severity TEXT NOT NULL)`);
  const insert = db.prepare('INSERT INTO reports VALUES (?, ?, ?, ?, ?)');
  const latest = db.prepare('SELECT * FROM reports ORDER BY rowid DESC LIMIT 100');
  const lookup = db.prepare('SELECT address_key FROM reports WHERE id=?');
  return {
    latest: () => latest.all(),
    building: id => lookup.get(id)?.address_key,
    record(payload) {
      const address = uniqueBuildingKey(payload?.address_ref);
      const severity = payload?.severity ?? 'medium';
      if (!address || !['offline', 'intermittent', 'slow', 'other'].includes(payload.symptom) || !['low', 'medium', 'high'].includes(severity)) return null;
      const id = `inc_${randomUUID()}`;
      insert.run(id, new Date().toISOString(), address, payload.symptom, severity);
      return { id, address, severity };
    },
  };
}

// This listener shares neither routes nor credentials with the general DSH API.
export async function listenIncidentDesk(socket, { reports, listOutages, change }) {
  const buildings = deskBuildings();
  const server = createServer(async (req, res) => {
    const send = (code, value) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
    try {
      if (req.method === 'GET' && req.url === '/desk') {
        const rows = listOutages();
        const promoted = new Map(rows.flatMap(o => (o.report_ids ?? []).map(r => [r, o.id])));
        const label = addressKey => {
          const building = deskBuilding(addressKey);
          return building ? { street: building.street, house: building.house } : {};
        };
        const outages = rows.map(({ id, address_key, from, until, active }) => ({ id, address_key, from, until, active, ...label(address_key) }));
        return send(200, { buildings, reports: reports.latest().map(r => ({ ...r, ...label(r.address_key), incident_id: promoted.get(r.id) ?? null })), outages });
      }
      if (req.method === 'GET' && req.url?.startsWith('/buildings?')) {
        const query = new URLSearchParams(req.url.slice('/buildings?'.length));
        const street = query.get('street')?.trim(), house = query.get('house')?.trim();
        if (query.size !== (query.has('house') ? 2 : 1) || !street || street.length < 2 || street.length > 160 || !/[\p{L}\d]/u.test(street) || /[\p{Cc}|]/u.test(street) || (house !== undefined && (house.length > 20 || !/^\d{1,5}\p{L}?(?: *(?:[/.-]|к(?:орп(?:ус)?\.?)?|с(?:тр(?:оение)?\.?)?) *\d{1,5}\p{L}?| +лит(?:ера)?\.? *\p{L})?$/iu.test(house)))) return send(400, {});
        return send(200, searchDeskBuildings(street, house));
      }
      if (req.method !== 'POST' || req.url !== '/outages') return send(404, {});
      const chunks = []; let bytes = 0;
      for await (const chunk of req) {
        if ((bytes += chunk.length) > 1024) return send(400, {});
        chunks.push(chunk);
      }
      let input;
      try { input = JSON.parse(Buffer.concat(chunks)); } catch { return send(400, {}); }
      const field = { create: 'address_key', promote: 'report_id', finish: 'id' }[input?.action];
      if (typeof field !== 'string' || typeof input[field] !== 'string' || Object.keys(input).length !== 2) return send(400, {});
      if (input.action === 'promote') {
        input.address_key = reports.building(input.report_id);
        if (!input.address_key) return send(404, {});
      }
      const { code, id } = await change(input);
      send(code, { id });
    } catch { send(503, {}); }
  });
  const entry = await lstat(socket).catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (entry) {
    if (!entry.isSocket()) throw new Error('Incident desk path is not a socket');
    const probe = createConnection(socket);
    try { await once(probe, 'connect'); throw new Error('Incident desk socket in use'); }
    catch (error) { if (error.code !== 'ECONNREFUSED') throw error; }
    finally { probe.destroy(); }
    await unlink(socket);
  }
  server.listen(socket);
  await once(server, 'listening');
  await chmod(socket, 0o600);
  return server;
}
