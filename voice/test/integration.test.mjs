import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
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
const string = (text) => Buffer.concat([Buffer.from([0x0a, Buffer.byteLength(text)]), Buffer.from(text)]);
const pcm = Uint8Array.of(0xff, 0xfb, 0x90, 0x64);

test('120 seconds of PCM pass through both relays; excess declared length fails before playback', async t => {
  const { open, turn, speech, behavior } = await harness(t);
  const id = await open();
  const size = 120 * 24000 * 2;
  behavior.stream = res => res.end(Buffer.alloc(size));
  const getAudio = async () => speech(id, (await (await turn(id)).json()).replyId);
  const full = await getAudio();
  assert.equal(full.status, 200);
  assert.equal((await full.arrayBuffer()).byteLength, size);
  behavior.stream = res => res.end(Buffer.alloc(size + 2));
  assert.equal((await getAudio()).status, 502);
});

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
    res.setHeader('Content-Type', 'audio/pcm');
    if (behavior.stream) return behavior.stream(res);
    return res.end(pcm);
  }));
  const voice = await listen(t, voiceServer({ key: 'offline-test-key', base: provider }));
  let cookies = 0;
  const middleware = await listen(t, createServer(async (req, res) => {
    const body = await readRequest(req, 800_000);
    seen.middleware.push({ url: req.url, body, headers: req.headers });
    if (req.url === '/api/whoami') return res.writeHead(204, {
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
  const origin = `http://127.0.0.1:${port}`;
  await listen(t, demoServer({ origin, middlewareUrl: `${middleware}/api`, voiceUrl: voice, ...options.limits }), port);
  function request(path, { method = 'POST', headers = {}, ...rest } = {}) {
    return fetch(`${origin}${path}`, { method, headers: { Origin: origin, ...headers }, ...rest });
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
  return { request, open, turn, speech, behavior, seen };
}

test('live-shaped path: WAV → Whisper → Protobuf with cookie → reply → Gemini audio, once', async (t) => {
  const { request, open, turn, speech, seen } = await harness(t);
  const id = await open();
  const nextCall = await open();
  const response = await turn(id);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(Object.keys(result), ['replyId']);
  assert.equal((await speech(nextCall, result.replyId)).status, 409);
  const voiced = await speech(id, result.replyId);
  assert.equal(voiced.status, 200);
  assert.equal(voiced.headers.get('content-type'), 'audio/pcm');
  assert.deepEqual(new Uint8Array(await voiced.arrayBuffer()), pcm);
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
    model: 'google/gemini-3.8-flash-tts', input: 'Проверьте кабель.', voice: 'Fenrir', instructions: 'feminine, empathetic, professional',
    response_format: 'pcm', output_delivery: 'stream',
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
  const { open, turn, speech, behavior, seen } = await harness(t);
  behavior.stream = (res) => {
    res.once('close', upstreamClosed.resolve);
    res.write(pcm);
  };
  const id = await open();
  const { replyId } = await (await turn(id)).json();
  const controller = new AbortController();
  const response = await speech(id, replyId, { signal: controller.signal });
  assert.deepEqual((await response.body.getReader().read()).value, pcm);
  controller.abort();
  await Promise.race([upstreamClosed.promise, new Promise((_, reject) => {
    setTimeout(() => reject(new Error('provider stream was not canceled')), 2000).unref();
  })]);
  assert.equal(seen.middleware.filter(({ url }) => url === '/api/sendMessage').length, 1);
  assert.equal(seen.voice.length, 2);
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
