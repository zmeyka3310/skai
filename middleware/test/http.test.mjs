import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import protobuf from 'protobufjs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { aggregate } from '../../admin/server/utils/insights.mjs';

async function listen(handler) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

async function close(server) {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks);
}

const schema = protobuf.loadSync(fileURLToPath(new URL('../../entities.proto', import.meta.url)));
const encode = (type, value) => {
  const codec = schema.lookupType(type);
  return Buffer.from(codec.encode(codec.fromObject(value)).finish());
};
const decode = (type, bytes) => {
  const codec = schema.lookupType(type);
  return codec.toObject(codec.decode(bytes), { longs: String });
};
const pb = 'application/x-protobuf';
const fixture = encode('DshHistory', {
  uid: '18446744073709551615',
  history: [{ text: 'old', client: true }, { text: 'Offline', client: true }, { text: 'Any lights?', media: Buffer.from('hi') }],
});
const replyBytes = encode('IngressMessage', { text: 'Check the cable' });

async function assertEmpty(response, status) {
  assert.equal(response.status, status);
  assert.equal(response.headers.get('content-type'), null);
  assert.equal(await response.text(), '');
}

test('middleware HTTP flow', { timeout: 15_000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'skai-sessions-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const calls = { history: [], decisions: [], sends: [] };
  let answer = { type: 'choice', choice: 'TECH_SUPPORT' };
  let history = fixture;
  let historyStatus = 200;
  let historyType = pb;
  let sendStatus = 201;
  let gate;
  const upstream = await listen(async (req, res) => {
    switch (req.url.split('?')[0]) {
      case '/history':
        calls.history.push({ url: req.url, authorization: req.headers.authorization, cookie: req.headers.cookie });
        res.writeHead(historyStatus, { 'content-type': historyType }).end(history);
        return;
      case '/api/alpha/decisions':
        calls.decisions.push({ body: JSON.parse((await readBody(req)).toString()), authorization: req.headers.authorization });
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ answers: { category: answer } }));
        return;
      case '/sendMessage':
        calls.sends.push({
          bytes: await readBody(req), authorization: req.headers.authorization,
          cookie: req.headers.cookie, type: req.headers['content-type'],
        });
        res.setHeader('set-cookie', 'upstream=private');
        if (sendStatus === 201) res.setHeader('x-skai-tools', 'skai_lookup_address,unregistered,skai_router');
        await gate;
        res.writeHead(sendStatus, { 'content-type': pb }).end(sendStatus === 204 ? undefined : replyBytes);
        return;
      default:
        res.writeHead(404).end();
    }
  });
  t.after(() => close(upstream.server));

  const reserved = await listen();
  const port = reserved.server.address().port;
  const base = reserved.url;
  await close(reserved.server);
  let app;
  await writeFile(join(dir, '.env'), [
    'NITRO_HOST=127.0.0.1', `NITRO_PORT=${port}`,
    'MIDDLEWARE_SESSION_DIR=sessions', `DSH_BASE_URL=${upstream.url}`, 'DSH_API_TOKEN=dsh-test',
    'DSH_SEND_TIMEOUT_MS=1000', 'OPENROUTER_API_KEY=router-test',
    `OPENROUTER_DECISIONS_URL=${upstream.url}/api/alpha/decisions`, '',
  ].join('\n'));
  const stop = async () => {
    if (app && app.exitCode === null && app.signalCode === null) {
      const done = once(app, 'exit');
      app.kill('SIGKILL');
      await done;
    }
  };
  t.after(stop);
  let diagnostics = '';
  const debugLines = () => diagnostics.split('\n').filter((line) => line.startsWith('{')).map(JSON.parse)
    .filter((entry) => entry.service === 'middleware' && entry.level === 'debug');
  async function start(env = {}) {
    diagnostics = '';
    app = spawn('bun', [fileURLToPath(new URL('../.output/server/index.mjs', import.meta.url))], {
      cwd: dir,
      env: { PATH: process.env.PATH, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    for (const stream of [app.stdout, app.stderr]) stream.on('data', (chunk) => { diagnostics += chunk; });
    for (let i = 0; i < 100 && app.exitCode === null; i++) {
      try {
        if ((await fetch(`${base}/history`)).status === 401) return;
      } catch { /* The server is still starting. */ }
      await delay(20);
    }
    assert.fail(`Middleware did not start: ${diagnostics}`);
  }
  const archive = join(dir, 'archive');
  const capture = { SKAI_DEMO_CHAT_ARCHIVE: '1', SKAI_DEMO_CONVERSATIONS_DIR: archive, SKAI_LIVE_CHAT_PHOTOS: '1' };
  await start(capture);
  const request = (route, init) => fetch(`${base}/${route}`, init);

  await assertEmpty(await request('history'), 401);
  await assertEmpty(await request('sendMessage', { method: 'POST' }), 401);
  await assertEmpty(await request('history', { headers: { cookie: 'token=invalid' } }), 401);
  assert.equal(calls.history.length, 0);

  const issued = await request('whoami');
  await assertEmpty(issued, 204);
  assert.equal(issued.headers.get('x-skai-chat-photos'), '1');
  assert.equal(issued.headers.get('cache-control'), 'no-store');
  const setCookie = issued.headers.get('set-cookie');
  const [cookie] = setCookie.split(';');
  assert.match(cookie, /^token=[A-Za-z0-9_-]{43}$/);
  for (const flag of [/; HttpOnly/i, /; Secure/i, /; SameSite=Strict/i, /; Path=\//i]) assert.match(setCookie, flag);
  const headers = { cookie };
  const reused = await request('whoami', { headers });
  await assertEmpty(reused, 204);
  assert.equal(reused.headers.get('set-cookie'), setCookie);
  const proxied = await request('history', { headers });
  assert.equal(proxied.status, 200);
  assert.equal(proxied.headers.get('content-type'), pb);
  const proxiedBytes = Buffer.from(await proxied.arrayBuffer());
  assert.deepEqual(proxiedBytes, fixture);
  assert.equal(decode('IngressHistory', proxiedBytes).history.at(-1).text, 'Any lights?');
  const uid = new URL(calls.history[0].url, upstream.url).searchParams.get('uid');
  assert(BigInt(uid) > 0n && BigInt(uid) < 2n ** 64n);
  assert.equal(calls.history[0].authorization, 'Bearer dsh-test');

  await stop();
  await start(capture);
  assert.equal((await request('history', { headers })).status, 200);
  assert.equal(calls.history.at(-1).url, `/history?uid=${uid}`);
  assert.equal(calls.history.at(-1).cookie, undefined);
  const recovered = await request('whoami', { headers: { cookie: 'token=invalid' } });
  await assertEmpty(recovered, 204);
  const [second] = recovered.headers.get('set-cookie').split(';');
  assert.notEqual(second, cookie);
  await request('history', { headers: { cookie: second } });
  assert.notEqual(calls.history.at(-1).url, `/history?uid=${uid}`);

  const sendBytes = (body, type = pb) => request('sendMessage', {
    method: 'POST', headers: { ...headers, 'content-type': type }, body,
  });
  const send = (message) => sendBytes(encode('IngressMessage', message));
  const message = { text: 'No lights', client: true, media: Buffer.from([0, 255, 2]) };
  await assertEmpty(await send({ ...message, client: false }), 400);
  await assertEmpty(await sendBytes(Buffer.from([0x0a, 0x03, 0x41])), 400);
  await assertEmpty(await sendBytes('{}', 'application/json'), 415);
  assert.equal(calls.decisions.length, 0);

  let release;
  gate = new Promise((resolve) => { release = resolve; });
  let returned = false;
  const pending = send(message).then((response) => { returned = true; return response; });
  try {
    for (let i = 0; i < 50 && calls.sends.length === 0; i++) await delay(10);
    assert.equal(calls.sends.length, 1);
    assert.equal(returned, false, 'middleware must wait for Dsh to reply');
    const sent = calls.sends[0];
    assert.equal(sent.authorization, 'Bearer dsh-test');
    assert.equal(sent.cookie, undefined);
    assert.equal(sent.type, pb);
    assert.deepEqual(decode('DshMessage', sent.bytes), { message, uid, category: 2 });
    const decision = calls.decisions[0];
    assert.equal(decision.authorization, 'Bearer router-test');
    assert.equal(decision.body.model, 'perplexity/pplx-decider-flash-v1.3:free');
    assert.deepEqual(JSON.parse(decision.body.state), ['Client: old', 'Client: Offline', 'Dsh: Any lights?', '(LAST) Client: No lights']);
    const question = decision.body.questions.category;
    assert.equal(question.type, 'choice');
    assert.equal(question.instructions, 'Classify the message in an internet provider support chat');
    assert.deepEqual(Object.keys(question.criteria), ['ABUSE', 'END', 'TECH_SUPPORT', 'BILLING', 'SALES', 'HUMAN']);
  } finally {
    release();
  }
  const reply = await pending;
  assert.equal(reply.status, 201);
  assert.equal(reply.headers.get('set-cookie'), null);
  assert.equal(reply.headers.get('x-skai-tools'), null);
  assert.equal(reply.headers.get('content-type'), pb);
  assert.deepEqual(Buffer.from(await reply.arrayBuffer()), replyBytes);

  answer = { type: 'choice', choice: 'ABUSE' };
  await assertEmpty(await send(message), 422);
  answer = { type: 'choice', choice: 'constructor' };
  await assertEmpty(await send(message), 502);
  assert.equal(calls.sends.length, 1);

  historyType = 'application/json';
  history = '{}';
  await assertEmpty(await request('history', { headers }), 502);
  historyStatus = 503;
  await assertEmpty(await request('history', { headers }), 503);
  await assertEmpty(await send(message), 502);
  assert.equal(calls.decisions.length, 3);
  historyStatus = 200;
  historyType = 'application/protobuf';
  history = Buffer.alloc(0);
  const textOnly = { text: message.text, client: true };
  answer = { type: 'choice', choice: 'TECH_SUPPORT' };
  assert.equal((await send(textOnly)).status, 201);
  answer = { type: 'choice', choice: 'END' };
  await assertEmpty(await send(message), 409);
  sendStatus = 204;
  const empty = await send(textOnly);
  assert.equal(empty.status, 204);
  assert.equal(await empty.text(), '');
  assert.deepEqual(JSON.parse(calls.decisions.at(-1).body.state), ['(LAST) Client: No lights']);

  const priorSends = calls.sends.length;
  gate = new Promise((resolve) => { release = resolve; });
  try {
    assert.equal((await send(textOnly)).status, 504);
    assert.equal(calls.sends.length, priorSends + 1, 'never retry a Dsh send');
  } finally {
    release();
  }

  const files = await readdir(archive);
  assert.equal(files.length, 1);
  const rows = (await readFile(join(archive, files[0]), 'utf8')).trimEnd().split('\n').map(JSON.parse);
  assert.equal(rows.length, 3, 'only text-only submissions are archived outside photo sessions');
  assert.deepEqual(rows.map(({ user, reply }) => [user, reply]), [
    ['No lights', 'Check the cable'], ['No lights', ''], ['No lights', ''],
  ]);
  assert.deepEqual(rows[0].tools, ['skai_lookup_address', 'skai_router']);
  assert.ok(rows.slice(1).every(row => Object.keys(row).sort().join(',') === 'at,reply,truncated,user'));

  await stop();
  const logs = debugLines();
  const classified = logs.find((entry) => entry.event === 'message.classified' && entry.category === 'TECH_SUPPORT');
  assert.ok(classified?.requestId);
  assert.deepEqual(logs.filter((entry) => entry.requestId === classified.requestId).map((entry) => entry.event), [
    'request.start', 'session.accepted', 'message.decoded', 'dsh.start', 'dsh.finish', 'decision.start',
    'decision.finish', 'message.classified', 'dsh.start', 'dsh.finish', 'request.finish',
  ]);
  assert.ok(logs.some((entry) => entry.requestId === classified.requestId &&
    entry.event === 'decision.finish' && entry.category === 'TECH_SUPPORT'));
  assert.ok(logs.some((entry) => entry.event === 'decision.finish' && entry.category === 'ABUSE'));
  assert.ok(logs.some((entry) => entry.event === 'session.issued'));
  assert.ok(logs.some((entry) => entry.event === 'request.error' && entry.status === 422));
  assert.ok(logs.some((entry) => entry.event === 'decision.error' && entry.reason === 'invalid_answer'));
  assert.ok(logs.some((entry) => entry.event === 'dsh.error' && entry.timedOut));
  for (const sensitive of [cookie.slice('token='.length), uid, 'dsh-test', 'router-test', message.text, 'Any lights?', upstream.url]) {
    assert.ok(!diagnostics.includes(sensitive), 'logs must not contain sensitive request data');
  }

  await start({ MIDDLEWARE_DEBUG: 'false' });
  const disabled = await request('whoami');
  await assertEmpty(disabled, 204);
  assert.equal(disabled.headers.get('x-skai-chat-photos'), null);
  await assertEmpty(await send(message), 409);
  assert.equal((await send(textOnly)).status, 204);
  assert.equal((await readFile(join(archive, files[0]), 'utf8')).trimEnd().split('\n').length, rows.length);
  await stop();
  assert.deepEqual(debugLines(), []);
});

test('real Dsh HTTP flow: voice metrics, captioned photo delivery, history, and archive exclusion', { timeout: 15_000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'skai-voice-count-'));
  const children = [];
  t.after(async () => {
    for (const { child, done } of children) { child.kill(); await done; }
    await rm(dir, { recursive: true, force: true });
  });
  function start(bin, script, env) {
    const child = spawn(bin, [fileURLToPath(new URL(script, import.meta.url))], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
    children.push({ child, done: once(child, 'exit') });
    return child;
  }
  const analytics = join(dir, 'analytics');
  const archive = join(dir, 'archive');
  const staff = join(dir, 'staff');
  await mkdir(staff);
  const productPhoto = await readFile(new URL('../../client/site/img/devices_WR3000.jpg', import.meta.url));
  const decisions = await listen(async (req, res) => {
    const body = (await readBody(req)).toString();
    assert.ok(!body.includes(productPhoto.toString('base64')), 'image must not reach a classifier');
    const state = JSON.parse(body).state;
    const turns = Array.isArray(state) ? state : JSON.parse(state);
    const choice = turns.at(-1).endsWith('off-topic') ? 'ABUSE' : 'TECH_SUPPORT';
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ answers: {
      category: { type: 'choice', choice }, intent: { choice: 'troubleshooting' }, needs_agent: { noul: body.includes('TEST_VISIT') ? 1 : 0 },
    } }));
  });
  t.after(() => close(decisions.server));
  const dshPort = await listen();
  const portForDsh = dshPort.server.address().port;
  await close(dshPort.server);
  const bin = join(dir, 'fake-dsh');
  const stderrMarker = 'synthetic-private-runtime-stderr';
  await writeFile(bin, `#!/bin/sh\nprintf '%s\\n' '${stderrMarker}' >&2\nexec '${process.execPath}' '${fileURLToPath(new URL('../../admin/test/fake-dsh.mjs', import.meta.url))}'\n`, { mode: 0o700 });
  const dsh = start(process.execPath, '../../dsh-server/src/server.js', {
    PORT: String(portForDsh), SKAI_VAR_DIR: dir, SKAI_DSH_HOME: dir, AGENT_CWD: dir, DSH_BIN: bin, SKAI_ANALYTICS_DIR: analytics,
    DECIDER_URL: `${decisions.url}/decisions`, DSH_API_TOKEN: 'dsh-test', SKAI_CONVERSATIONS_DIR: staff, SKAI_ARCHIVE_CONVERSATIONS: '1',
    SKAI_LIVE_CHAT_PHOTOS: '1',
  });
  let dshOutput = '';
  const dshBase = await new Promise((resolve, reject) => {
    dsh.stderr.on('data', (chunk) => {
      dshOutput += chunk;
      const address = dshOutput.match(/skai dsh-server on (http:\/\/127\.0\.0\.1:[1-9]\d*)\n/u)?.[1];
      if (address) resolve(address);
    });
    dsh.once('exit', () => reject(new Error(dshOutput)));
  });
  const reserved = await listen();
  const base = reserved.url;
  const port = reserved.server.address().port;
  await close(reserved.server);
  const app = start('bun', '../.output/server/index.mjs', {
    PATH: process.env.PATH, NITRO_HOST: '127.0.0.1', NITRO_PORT: String(port), MIDDLEWARE_SESSION_DIR: join(dir, 'sessions'),
    DSH_BASE_URL: dshBase, DSH_API_TOKEN: 'dsh-test', SKAI_DEMO_CHAT_ARCHIVE: '1', SKAI_DEMO_CONVERSATIONS_DIR: archive,
    OPENROUTER_API_KEY: 'router-test', OPENROUTER_DECISIONS_URL: `${decisions.url}/decisions`,
    SKAI_LIVE_CHAT_PHOTOS: '1',
  });
  let ready = false;
  for (let i = 0; i < 100 && app.exitCode === null; i++) {
    try { ready = (await fetch(`${base}/history`)).status === 401; } catch { /* Starting. */ }
    if (ready) break;
    await delay(20);
  }
  assert.ok(ready);
  for (const channel of ['voice', undefined]) {
    const session = await fetch(`${base}/whoami`);
    const cookie = session.headers.get('set-cookie').split(';')[0];
    const response = await fetch(`${base}/sendMessage`, {
      method: 'POST', headers: { cookie, 'content-type': pb, ...(channel ? { 'x-skai-channel': channel } : {}) },
      body: encode('IngressMessage', { text: 'Привет', client: true }),
    });
    assert.equal(response.status, 200);
    assert.match(decode('IngressMessage', Buffer.from(await response.arrayBuffer())).text, /^(Здравствуйте|Привет)/u);
  }
  const events = (await readFile(join(analytics, 'events.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  for (const type of ['turn', 'dialogue']) {
    assert.deepEqual(events.filter((row) => row.type === type).map((row) => row.channel), ['voice', 'chat']);
  }
  const now = Date.now();
  const dashboard = aggregate({ events, outages: [], signals: [] }, { range: '24h', channel: 'all', now });
  assert.equal(dashboard.dialogueActivity.reduce((sum, row) => sum + row.voice, 0), 1);
  assert.equal(dashboard.dialogueActivity.reduce((sum, row) => sum + row.chat, 0), 1);
  assert.deepEqual((await readdir(archive)).sort().map((name) => name.split('-')[0]), ['chat', 'voice']);

  const session = await fetch(`${base}/whoami`);
  const cookie = session.headers.get('set-cookie').split(';')[0];
  const sendPhotoTurn = (text, media) => fetch(`${base}/sendMessage`, {
    method: 'POST', headers: { cookie, 'content-type': pb },
    body: encode('IngressMessage', { text, client: true, ...(media ? { media } : {}) }),
  });
  const photoReply = await sendPhotoTurn('Фото тестового роутера', productPhoto);
  assert.equal(photoReply.status, 200);
  assert.equal(decode('IngressMessage', Buffer.from(await photoReply.arrayBuffer())).text, 'Test photo received');
  assert.ok(!dshOutput.includes(stderrMarker), 'showcase must not print raw DSH runtime stderr');
  assert.equal((await sendPhotoTurn('Какая модель?')).status, 200);
  const restored = await fetch(`${base}/history`, { headers: { cookie } });
  assert.equal(restored.status, 200);
  const [photoMessage] = decode('IngressHistory', Buffer.from(await restored.arrayBuffer())).history;
  assert.deepEqual(photoMessage, { text: 'Фото тестового роутера', client: true, media: productPhoto });
  for (const path of [archive, staff]) assert.equal((await readdir(path)).length, 2, 'photo session is not copied to an archive');
  const crmCookie = (await fetch(`${base}/whoami`)).headers.get('set-cookie').split(';')[0];
  const submit = text => fetch(`${base}/sendMessage`, { method: 'POST', headers: { cookie: crmCookie, 'content-type': pb }, body: encode('IngressMessage', { text, client: true }) });
  const db = new DatabaseSync(join(dir, 'crm/requests.sqlite'), { readOnly: true });
  try {
    const offer = async () => assert.match(decode('IngressMessage', Buffer.from(await (await submit('TEST_VISIT')).arrayBuffer())).text, /Подтверждаете/);
    const count = () => db.prepare('SELECT count(*) AS n FROM requests').get().n;
    await offer();
    assert.equal((await submit('off-topic')).status, 422);
    assert.equal((await submit('Да')).status, 200);
    assert.equal(count(), 0);
    await offer();
    const captioned = await fetch(`${base}/sendMessage`, { method: 'POST', headers: { cookie: crmCookie, 'content-type': pb }, body: encode('IngressMessage', { text: 'Да', media: productPhoto, client: true }) });
    assert.equal(captioned.status, 200);
    assert.equal(decode('IngressMessage', Buffer.from(await captioned.arrayBuffer())).text, 'Test photo received');
    assert.equal(count(), 0, 'a photo caption is not a standalone booking confirmation');
    await offer();
    assert.equal((await submit('Да')).status, 200);
    assert.equal(count(), 1);
  } finally { db.close(); }
});
