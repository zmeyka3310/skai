// Inside the DSH image: node scripts/test-crm-provider.mjs (no network or key needed).
// Exercise the actual SDK, plugin schemas, tool context, HTTP handlers and disk write.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { decodeIngressMessage, encodeDshMessage } from '/app/src/wire.js';

const dir = await mkdtemp(join(tmpdir(), 'skai-crm-sdk-'));
const origin = 'http://127.0.0.1:8099'; // port configured in the image's plugin profile
const { address_ref } = (await import('/app/src/synth.js')).lookupAddress({ street: 'Невский', house: '28' });
const client = { address_ref, apartment: '3', client_name: 'Демо', phone: '+12025550100' };
let step = 0, visitId, windows, reportId, failure;
const provider = createServer(async (req, res) => {
  try {
    const chunks = []; for await (const part of req) chunks.push(part);
    const body = JSON.parse(Buffer.concat(chunks));
    // Force tool use via the local provider fixture; production routing still uses the decider.
    if (req.url.endsWith('/decisions')) return res.end(JSON.stringify({ answers: { needs_agent: { noul: 1 } } }));
    const latest = body.messages.at(-1).content;
    const raw = Array.isArray(latest) && latest.find(b => b.type === 'tool_result');
    let result;
    if (raw) {
      assert.ok(!raw.is_error);
      result = JSON.parse(typeof raw.content === 'string' ? raw.content : raw.content.map(block => block.text).join(''));
      assert.ok(!result.error, result.error);
    }
    let name, input;
    switch (++step) {
      case 1: name = 'skai_visit_windows'; input = {}; break;
      case 2: windows = result.windows; name = 'skai_book_visit'; input = { ...client, reason: 'Тест', window_id: windows[0].id }; break;
      case 3: assert.equal(result.status, 'awaiting_confirmation'); break;
      case 4: assert.ok(JSON.stringify(latest).includes(visitId)); name = 'skai_edit_visit'; input = { visit_id: visitId, window_id: windows[1].id }; break;
      case 5: assert.equal(result.status, 'awaiting_confirmation'); break;
      case 6: name = 'skai_create_lead'; input = { ...client, tariff_id: 'home-500' }; break;
      case 7: assert.equal(result.status, 'awaiting_confirmation'); break;
      case 8: name = 'skai_lookup_address'; input = { street: 'Невский', house: '28' }; break;
      case 9: assert.equal(result.outage, null); name = 'skai_create_incident'; input = { address_ref: result.address_ref, symptom: 'slow', severity: 'low' }; break;
      case 10: reportId = result.id; assert.match(reportId, /^inc_/); break;
      case 11: name = 'skai_lookup_address'; input = { street: 'Невский', house: '28' }; break;
      case 12: assert.equal(result.outage.until, until); break;
      default: throw Error('unexpected model call');
    }
    if (name) assert.ok(body.tools.some(tool => tool.name === name), `missing tool ${name}`);
    const events = [
      { type: 'message_start', message: { id: `msg_${step}`, type: 'message', role: 'assistant', content: [], model: body.model, stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0 } } },
      { type: 'content_block_start', index: 0, content_block: name ? { type: 'tool_use', id: `tool_${step}`, name, input: {} } : { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: name ? { type: 'input_json_delta', partial_json: JSON.stringify(input) } : { type: 'text_delta', text: 'Готово.' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: name ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 4 } },
      { type: 'message_stop' },
    ];
    res.writeHead(200, { 'content-type': 'text/event-stream' }).end(events.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''));
  } catch (err) { failure = err; res.writeHead(400).end(); }
});
provider.listen(0, '127.0.0.1'); await once(provider, 'listening');
const local = `http://127.0.0.1:${provider.address().port}`;
const until = new Date(Date.now() + 3600000).toISOString();
const dsh = spawn(process.execPath, ['src/server.js'], { env: { ...process.env, SKAI_VAR_DIR: dir, SKAI_CRM_DIR: join(dir, 'crm'), SKAI_DSH_TURN_TIMEOUT_MS: '10000', PORT: '8099', HOST: '127.0.0.1', DEEPSEEK_API_KEY: 'fixture-only', DSH_INFERENCE_BASE_URL: local, DECIDER_URL: local }, stdio: ['ignore', 'ignore', 'pipe'] });
try {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('DSH did not start')), 8000);
    dsh.stderr.on('data', chunk => { if (String(chunk).includes('skai dsh-server on')) { clearTimeout(timer); resolve(); } });
  });
  for (const [category, text] of [['TECH_SUPPORT', 'Записать визит'], ['TECH_SUPPORT', 'Перенести визит'], ['SALES', 'Создать заявку']]) {
    const response = await fetch(`${origin}/sendMessage`, { method: 'POST', body: encodeDshMessage({ category, uid: 101n, message: { text, client: true } }) });
    if (failure) throw failure;
    assert.equal(response.status, 200);
    assert.match(decodeIngressMessage(Buffer.from(await response.arrayBuffer())).text, /Подтверждаете/);
    const confirmed = await fetch(`${origin}/sendMessage`, { method: 'POST', body: encodeDshMessage({ category, uid: 101n, message: { text: 'Да', client: true } }) });
    const receipt = decodeIngressMessage(Buffer.from(await confirmed.arrayBuffer())).text;
    if (step === 3) visitId = receipt.match(/visit_[\w-]+/)[0];
    else assert.ok(receipt.includes(step === 5 ? visitId : 'lead_'));
  }
  assert.equal(step, 7);
  const db = new DatabaseSync(join(dir, 'crm/requests.sqlite'), { readOnly: true });
  try {
    assert.equal(db.prepare('SELECT count(*) AS n FROM requests').get().n, 2);
    assert.equal(db.prepare('SELECT window_id FROM requests WHERE id=?').get(visitId).window_id, windows[1].id);
  } finally { db.close(); }
  for (const [i, text] of ['Низкая скорость интернета', 'Проверьте ещё раз'].entries()) {
    if (i) {
      const response = await fetch(`${origin}/v1/ops/outages`, { method: 'POST', body: JSON.stringify({ street: 'Невский', house: '28', from: new Date(), until }) });
      assert.equal(response.status, 200);
    }
    const response = await fetch(`${origin}/sendMessage`, { method: 'POST', body: encodeDshMessage({ category: 'TECH_SUPPORT', uid: 102n, message: { text, client: true } }) });
    if (failure) throw failure;
    assert.equal(response.status, 200);
  }
  assert.equal(step, 12);
  const reports = new DatabaseSync(join(dir, 'incident-reports.sqlite'), { readOnly: true });
  try { assert.equal(reports.prepare('SELECT symptom FROM reports WHERE id=?').get(reportId).symptom, 'slow'); }
  finally { reports.close(); }
  console.log('Native DSH tools passed: booking, edit, lead, incident report and confirmed outage lookup.');
} finally { dsh.kill(); provider.close(); await rm(dir, { recursive: true, force: true }); }
