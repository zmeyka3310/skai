import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, request as httpRequest } from 'node:http';
import test from 'node:test';
import { demoServer } from '../demo/server.mjs';
import { voiceServer } from '../service.mjs';
import { wav } from '../demo/public/detector.mjs';
import { readRequest } from '../http.mjs';

const audio = Buffer.from(wav([new Float32Array(3200).fill(0.025)]));
const transcript = 'Роутер не работает';
const reply = '**Проверьте кабель.**';
const pb = 'application/x-protobuf';
// Hand-built fixtures ensure the integration doesn't just test the same codec twice.
const string = (text) => {
  const len = Buffer.byteLength(text);
  return Buffer.concat([Buffer.from(len < 128 ? [10, len] : [10, (len & 127) | 128, len >>> 7]), Buffer.from(text)]);
};
const mp3 = Uint8Array.of(0xff, 0xfb, 0x90, 0x64);
const voiceToken = 'a'.repeat(64);

// Speak HTTP like the local TLS-terminating proxy: fetch may rewrite Host or Sec-Fetch-*.
function proxied(url, { method, headers, body }) {
  return new Promise((resolve, reject) => {
    const req = httpRequest(url, { method, headers: { ...headers, ...(body ? { 'Content-Length': body.length } : {}) } }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => resolve(new Response(chunks.length ? Buffer.concat(chunks) : null,
        { status: res.statusCode, headers: res.headers })));
    });
    req.on('error', reject);
    req.end(body);
  });
}

async function listen(t, server, port = 0) {
  server.listen(port, '127.0.0.1');
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

async function harness(t, options = {}) {
  const seen = { voice: [], middleware: [] };
  const behavior = { transcript, reply, ...options.behavior };
  const provider = await listen(t, createServer(async (req, res) => {
    const body = JSON.parse(await readRequest(req, 1_000_000));
    seen.voice.push({ url: req.url, body, headers: req.headers });
    if (req.url === '/audio/transcriptions') {
      const { transcript: text, confidence } = behavior;
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ text, confidence }));
    }
    res.setHeader('Content-Type', 'audio/mpeg');
    if (behavior.stream) return behavior.stream(res);
    return res.end(mp3);
  }));
  const voice = await listen(t, voiceServer({ key: 'offline-test-key', token: voiceToken, base: provider }));
  let cookies = 0;
  const middleware = await listen(t, createServer(async (req, res) => {
    const body = await readRequest(req, 800_000);
    seen.middleware.push({ url: req.url, body, headers: req.headers });
    if (req.url === (options.production ? '/whoami' : '/api/whoami')) return res.writeHead(204, {
      'Set-Cookie': ['irrelevant=value', `token=test_${++cookies}; Path=/; Secure; HttpOnly; SameSite=Strict`],
    }).end();
    if (behavior.beforeReply) await behavior.beforeReply();
    if (behavior.status) return res.writeHead(behavior.status).end('do not reflect');
    if (behavior.breakReply) {
      res.writeHead(200, { 'Content-Type': pb, 'Content-Length': 500 });
      return res.write(string(behavior.reply), () => res.destroy());
    }
    return res.writeHead(200, { 'Content-Type': behavior.mime ?? pb }).end(string(behavior.reply));
  }));
  const reserved = createServer().listen(0, '127.0.0.1');
  await once(reserved, 'listening');
  const port = reserved.address().port;
  await new Promise((resolve) => reserved.close(resolve));
  const local = `http://127.0.0.1:${port}`;
  const origin = options.production ? 'https://skai.example.test' : local;
  const basePath = options.production ? '/voice-demo' : '';
  const demo = demoServer({ origin, basePath, voiceToken,
    middlewareUrl: options.production ? 'http://middleware:3000' : `${middleware}/api`, voiceUrl: voice,
    fetcher: (url, init) => fetch(url.replace(/^http:\/\/middleware:3000\//, `${middleware}/`), init),
    ...options.limits,
  });
  await listen(t, demo, port);
  function request(path, { method = 'POST', headers = {}, ...rest } = {}) {
    return (options.production ? proxied : fetch)(`${local}${basePath}${path}`, {
      method, headers: { Host: new URL(origin).host, ...(method === 'GET' ? {} : { Origin: origin }), ...headers }, ...rest,
    });
  }
  const open = async () => {
    const response = await request('/api/call');
    assert.equal(response.status, 201);
    assert.equal(response.headers.has('set-cookie'), false);
    const { callId, expiresAt } = await response.json();
    assert.ok(expiresAt > (options.limits?.now ?? Date.now)());
    return callId;
  };
  const turn = (id, body = audio) => request('/api/turn', { headers: { 'X-Call-Id': id, 'Content-Type': 'audio/wav' }, body });
  const speech = (id, replyId, options = {}) => request('/api/speech', { ...options, headers: { 'X-Call-Id': id, 'X-Reply-Id': replyId } });
  return { request, open, turn, speech, behavior, seen, voice, local };
}

test('empty upstream speech is rejected by the voice service and demo', async (t) => {
  const { voice, open, turn, speech } = await harness(t, { behavior: { stream: res => res.end() } });
  const direct = await fetch(`${voice}/speak`, {
    method: 'POST', headers: { Authorization: `Bearer ${voiceToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: reply }),
  });
  assert.equal(direct.status, 502);
  const id = await open();
  const { replyId } = await (await turn(id)).json();
  assert.equal((await speech(id, replyId)).status, 502);
});

test('production paths: HTTPS Host/Origin, redirect and assets, scoped calls, bearer-gated raw API', async (t) => {
  const { request, open, turn, speech, voice, local, seen } = await harness(t, { production: true });
  const alias = await request('?from=smoke', { method: 'GET', redirect: 'manual', headers: { 'Sec-Fetch-Site': 'cross-site' } });
  assert.equal(alias.status, 308);
  assert.equal(alias.headers.get('location'), '/voice-demo/?from=smoke');
  const page = await request('/', { method: 'GET', headers: { 'Sec-Fetch-Site': 'cross-site' } });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /src="\.\/app\.mjs"/);
  assert.match(html, /<canvas id="field"/);
  assert.doesNotMatch(html, /mascot|lottie/);
  for (const file of ['style.css', 'app.mjs', 'capture.mjs', 'audio.mjs', 'detector.mjs', 'turns.mjs', 'visual.mjs']) {
    assert.equal((await request(`/${file}`, { method: 'GET' })).status, 200);
  }
  for (const file of ['mascot.mjs', 'lottie.js', 'mascot.json', 'mascot-quiet.json', 'mascot-think.json']) {
    assert.equal((await request(`/${file}`, { method: 'GET' })).status, 404);
  }
  assert.equal((await request('/wait.wav', { method: 'GET' })).status, 404);
  assert.equal((await request('/', { method: 'GET', headers: { Host: 'wrong.example.test' } })).status, 403);
  assert.equal((await request('/api/call', { headers: { Origin: 'https://other.example.test' } })).status, 403);
  assert.equal((await request('/api/call', { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  assert.equal((await proxied(`${local}/api/call`, { method: 'POST', headers: { Host: 'skai.example.test' } })).status, 404);
  assert.equal((await fetch(`${voice}/health`)).status, 204);
  for (const path of ['speak', 'transcribe']) {
    for (const headers of [{}, { Authorization: `Bearer ${'b'.repeat(64)}` }]) {
      const denied = await fetch(`${voice}/${path}`, { method: 'POST', headers });
      assert.equal(denied.status, 401);
      assert.equal(denied.headers.get('www-authenticate'), 'Bearer');
    }
  }
  assert.equal(seen.voice.length, 0);
  const id = await open();
  const result = await turn(id);
  assert.equal(result.status, 200);
  const { replyId } = await result.json();
  assert.deepEqual(new Uint8Array(await (await speech(id, replyId)).arrayBuffer()), mp3);
  assert.equal((await request('/api/call', { method: 'DELETE', headers: { 'X-Call-Id': id } })).status, 204);
  assert.deepEqual(seen.middleware.map(({ url }) => url), ['/whoami', '/sendMessage']);
  assert.equal(seen.middleware[0].headers['x-skai-channel'], undefined);
  assert.equal(seen.middleware[1].headers['x-skai-channel'], 'voice');
});

test('live-shaped path: WAV → Whisper → Protobuf with cookie → reply → Nadia audio, once', async (t) => {
  const greeting = 'Привет! Я - Скай. Попробую помочь, или позову человека, если у меня не получится.';
  const { request, open, turn, speech, seen } = await harness(t, { behavior: { reply: `**${greeting}**` } });
  const id = await open();
  const nextCall = await open();
  const response = await turn(id);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(Object.keys(result), ['replyId']);
  assert.equal((await speech(nextCall, result.replyId)).status, 409);
  const voiced = await speech(id, result.replyId);
  assert.equal(voiced.status, 200);
  assert.equal(voiced.headers.get('content-type'), 'audio/mpeg');
  assert.deepEqual(new Uint8Array(await voiced.arrayBuffer()), mp3);
  assert.equal((await speech(id, result.replyId)).status, 409);
  assert.equal((await request('/api/call', { method: 'DELETE', headers: { 'X-Call-Id': id } })).status, 204);
  assert.equal((await turn(id)).status, 404);
  assert.deepEqual(seen.middleware.map(({ url }) => url), ['/api/whoami', '/api/whoami', '/api/sendMessage']);
  const sent = seen.middleware[2];
  assert.equal(sent.headers.cookie, 'token=test_1');
  assert.equal(sent.headers['content-type'], pb);
  assert.equal(sent.headers.authorization, undefined);
  assert.deepEqual(sent.body, Buffer.concat([string(transcript), Buffer.from([0x10, 1])]));
  assert.deepEqual(seen.voice.map(({ url }) => url), ['/audio/transcriptions', '/audio/speech']);
  for (const { headers } of seen.voice) {
    assert.equal(headers.authorization, 'Bearer offline-test-key');
    assert.equal(headers.cookie, undefined);
    assert.equal(headers['x-call-id'], undefined);
  }
  assert.deepEqual(seen.voice[0].body.input_audio, { data: audio.toString('base64'), format: 'wav' });
  assert.equal(seen.voice[0].body.model, 'openai/whisper-1');
  assert.equal(seen.voice[0].body.language, 'ru');
  assert.deepEqual(seen.voice[1].body, {
    model: 'bytedance-seed/seed-tts-3-0', input: greeting, voice: 'multi_female_nadia_v3_uranus_bigtts',
    instructions: 'feminine, empathetic, expressive',
    response_format: 'mp3', output_delivery: 'stream',
  });
});

test('rejects cross-origin, non-WAV and arbitrary speech inputs; low-confidence text never reaches Skai', async (t) => {
  const { request, open, turn, behavior, seen } = await harness(t);
  assert.equal((await request('/api/call', { headers: { Origin: 'https://example.test' } })).status, 403);
  const id = await open();
  assert.equal((await request('/api/speech', { body: JSON.stringify({ text: 'arbitrary' }) })).status, 400);
  assert.equal((await turn(id, Buffer.from('not wav'))).status, 400);
  assert.equal((await turn(id, Buffer.alloc(500_000))).status, 413);
  assert.equal(seen.voice.length, 0);
  behavior.confidence = 0.12;
  assert.equal((await turn(id)).status, 204);
  assert.equal(seen.voice.length, 1);
  assert.equal(seen.middleware.length, 1);
});

test('chat stays sequential, propagates status only, and will not replay or continue an ambiguous send', async (t) => {
  const { open, turn, behavior, seen } = await harness(t);
  const id = await open();
  const started = Promise.withResolvers();
  const pending = Promise.withResolvers();
  t.after(() => pending.resolve());
  behavior.beforeReply = () => { started.resolve(); return pending.promise; };
  const first = turn(id);
  await started.promise;
  assert.equal((await turn(id)).status, 409);
  behavior.status = 504;
  pending.resolve();
  const response = await first;
  assert.equal(response.status, 504);
  assert.equal(await response.text(), '');
  assert.equal((await turn(id)).status, 410);
  assert.equal(seen.middleware.filter(({ url }) => url === '/api/sendMessage').length, 1);
});

test('aborting streamed playback reaches the provider and does not resend chat', async (t) => {
  const upstreamClosed = Promise.withResolvers();
  const { open, turn, speech, request, behavior, seen } = await harness(t);
  behavior.stream = (res) => {
    res.once('close', upstreamClosed.resolve);
    res.write(mp3);
  };
  const id = await open();
  const { replyId } = await (await turn(id)).json();
  const controller = new AbortController();
  const response = await speech(id, replyId, { signal: controller.signal });
  assert.deepEqual((await response.body.getReader().read()).value, mp3);
  controller.abort();
  await Promise.race([upstreamClosed.promise, new Promise((_, reject) => {
    setTimeout(() => reject(new Error('provider stream was not canceled')), 2000).unref();
  })]);
  assert.equal(seen.middleware.filter(({ url }) => url === '/api/sendMessage').length, 1);
  assert.equal(seen.voice.length, 2);
  const followup = await request('/api/turn', { headers: { 'Content-Type': 'audio/wav', 'X-Call-Id': id, 'X-Speech-Interrupt': '1', 'X-Interrupted-Reply': replyId }, body: audio });
  assert.equal(followup.status, 200);
  const messages = seen.middleware.filter(({ url }) => url === '/api/sendMessage');
  assert.equal(messages.length, 2);
  assert.deepEqual(messages[1].body, Buffer.concat([string(`(INTERRUPT) ${transcript}`), Buffer.from([0x10, 1])]));
});

for (const complete of [true, false]) test(`barge-in excerpt uses ${complete ? 'full duration' : 'estimated duration'} and is consumed on chat acceptance`, async t => {
  const words = Array.from({ length: 30 }, (_, i) => `word${i + 1}`);
  const events = [];
  const original = `**${words.join(' ')}**`;
  const { open, turn, speech, request, behavior, seen } = await harness(t, { behavior: { reply: original }, limits: { trace: event => events.push(event) } });
  const id = await open();
  const { replyId } = await (await turn(id)).json();
  await (await speech(id, replyId)).arrayBuffer();
  const headers = { 'X-Call-Id': id, 'Content-Type': 'audio/wav', 'X-Speech-Interrupt': '1', 'X-Interrupted-Reply': replyId,
    'X-Played-Ms': '6000', ...(complete ? { 'X-Duration-Ms': '15000' } : {}) };
  behavior.reply = 'https://example.invalid'; // Accepted by chat, but cannot be spoken.
  assert.equal((await request('/api/turn', { headers, body: audio })).status, 502);
  behavior.reply = reply;
  assert.equal((await request('/api/turn', { headers, body: audio })).status, 200);
  const end = complete ? 12 : 15;
  const note = `(INTERRUPT) [Воспроизведено ${complete ? '40' : 'примерно 50'}%. Примерно до слов: «${words.slice(end - 10, end).join(' ')}».]\n`;
  const sends = seen.middleware.filter(x => x.url.endsWith('/sendMessage'));
  assert.deepEqual(events.filter(e => e.stage === 'agent_input').map(e => [e.turn, e.interrupt_context, e.text]),
    [[1, null, transcript], [2, note, note + transcript], [3, null, transcript]]);
  assert.deepEqual(events.filter(e => e.turn === 1).map(e => [e.stage, e.text]),
    [['recognized', transcript], ['agent_input', transcript], ['agent_response', original], ['tts_input', words.join(' ')]]);
  assert.deepEqual(sends.map(x => x.body), ['', note, ''].map(prefix => Buffer.concat([string(prefix + transcript), Buffer.from([16, 1])])));
});

test('422 keeps the call available and quotas run before opening more provider requests', async (t) => {
  const { open, turn, request, seen } = await harness(t, {
    behavior: { status: 422 }, limits: { callLimit: 1, turnLimit: 2, requestLimit: 1 },
  });
  const id = await open();
  const response = await turn(id);
  assert.equal(response.status, 422);
  assert.equal(await response.text(), '');
  assert.equal((await turn(id)).status, 429);
  assert.equal((await request('/api/call')).status, 429);
  assert.equal(seen.middleware.length, 2);
  assert.equal(seen.voice.length, 1);
});

test('non-protobuf success cannot become spoken output and expired calls cannot generate audio', async (t) => {
  let now = 0;
  const { open, turn, speech, behavior, seen } = await harness(t, {
    behavior: { mime: 'text/plain' }, limits: { now: () => now },
  });
  let id = await open();
  assert.equal((await turn(id)).status, 502);
  assert.equal((await turn(id)).status, 410);
  assert.equal(seen.voice.filter(({ url }) => url === '/audio/speech').length, 0);
  behavior.mime = 'application/protobuf';
  id = await open();
  const { replyId } = await (await turn(id)).json();
  now += 20 * 60_000;
  assert.equal((await speech(id, replyId)).status, 404);
  assert.equal(seen.voice.filter(({ url }) => url === '/audio/speech').length, 0);
});

for (const [scenario, behavior] of Object.entries({ 'middleware 500': { status: 500 }, 'truncated reply': { breakReply: true } })) {
  test(`${scenario} fences the chat session after dispatch`, async (t) => {
    const { open, turn, seen } = await harness(t, { behavior });
    const id = await open();
    assert.equal((await turn(id)).status, 502);
    assert.equal((await turn(id)).status, 410);
    assert.equal(seen.middleware.filter(({ url }) => url === '/api/sendMessage').length, 1);
  });
}
