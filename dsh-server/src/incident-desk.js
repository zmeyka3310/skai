import { randomUUID } from 'node:crypto';
import { chmod, lstat, unlink } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { deskBuildings, uniqueBuildingKey } from './synth.js';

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
  return {
    latest: () => latest.all(),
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
export async function listenIncidentDesk(socket, { reports, listOutages, publish }) {
  const buildings = deskBuildings();
  const server = createServer(async (req, res) => {
    const send = (code, value) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
    try {
      if (req.method === 'GET' && req.url === '/desk') {
        const outages = listOutages().map(({ address_key, from, until, active }) => ({ address_key, from, until, active }));
        return send(200, { buildings, reports: reports.latest(), outages });
      }
      if (req.method !== 'POST' || req.url !== '/outages') return send(404, {});
      const chunks = []; let bytes = 0;
      for await (const chunk of req) {
        if ((bytes += chunk.length) > 1024) return send(400, {});
        chunks.push(chunk);
      }
      let input;
      try { input = JSON.parse(Buffer.concat(chunks)); } catch { return send(400, {}); }
      const building = buildings.find(b => b.address_key === input?.address_key);
      const now = new Date(), end = new Date(input?.until);
      if (!building || !(end > now) || end.toISOString() !== input.until) return send(400, {});
      await publish({ ...building, from: now.toISOString(), until: input.until });
      send(201, { status: 'confirmed' });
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
