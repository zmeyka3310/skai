import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createHttpTransport, kindForStatus, TransportError } from '../src/transport.js';
import { decodeIngressMessage, encodeIngressHistory, encodeIngressMessage } from '../src/proto.js';

const PROTOBUF = 'application/x-protobuf';

function fakeFetch(routes) {
  const calls = [];
  const impl = async (url, init = {}) => {
    calls.push({ url, init });
    const route = routes[`${init.method || 'GET'} ${url}`] ?? routes[url];
    const result = typeof route === 'function' ? await route(init) : route;
    if (result instanceof Error) throw result;
    const body = result?.body ?? null;
    return new Response(body, { status: result?.status ?? 200, headers: result?.headers ?? {} });
  };
  impl.calls = calls;
  return impl;
}

test('whoami: GET, cookie-запрос с credentials, 204 — успех', async () => {
  const fetchImpl = fakeFetch({ 'GET /api/whoami': { status: 204 } });
  const transport = createHttpTransport({ apiBase: '/api/', fetchImpl });
  assert.equal(await transport.whoami(), true);
  assert.equal(fetchImpl.calls[0].url, '/api/whoami');
  assert.equal(fetchImpl.calls[0].init.credentials, 'include');
  assert.equal(fetchImpl.calls[0].init.method, 'GET');
});

test('history: бинарный IngressHistory декодируется по порядку', async () => {
  const bytes = encodeIngressHistory([
    { text: 'первое', client: true },
    { text: 'ответ', client: false },
  ]);
  const fetchImpl = fakeFetch({ 'GET /api/history': { status: 200, headers: { 'content-type': PROTOBUF }, body: bytes } });
  const transport = createHttpTransport({ apiBase: '/api', fetchImpl });
  const history = await transport.history();
  assert.deepEqual(history.map((m) => m.text), ['первое', 'ответ']);
});

test('send: protobuf-тело с client=true, ответ разбирается', async () => {
  const fetchImpl = fakeFetch({
    'POST /api/sendMessage': () => ({
      status: 200,
      headers: { 'content-type': PROTOBUF },
      body: encodeIngressMessage({ text: 'Проверил адрес', client: false }),
    }),
  });
  const transport = createHttpTransport({ apiBase: '/api', fetchImpl });
  const reply = await transport.send('Ленинградский 12');
  assert.equal(reply.text, 'Проверил адрес');

  const call = fetchImpl.calls[0];
  assert.equal(call.init.method, 'POST');
  assert.equal(call.init.headers['content-type'], PROTOBUF);
  assert.equal(call.init.credentials, 'include');
  assert.deepEqual(decodeIngressMessage(new Uint8Array(call.init.body)), { text: 'Ленинградский 12', client: true });
});

test('send: 204 — ответа нет, но это не ошибка', async () => {
  const fetchImpl = fakeFetch({ 'POST /api/sendMessage': { status: 204 } });
  const transport = createHttpTransport({ apiBase: '/api', fetchImpl });
  assert.deepEqual(await transport.send('привет'), { text: '' });
});

test('коды ошибок переводятся в стабильные виды', () => {
  assert.equal(kindForStatus(401), 'session');
  assert.equal(kindForStatus(422), 'offtopic');
  assert.equal(kindForStatus(413), 'input');
  assert.equal(kindForStatus(415), 'input');
  assert.equal(kindForStatus(502), 'unavailable');
  assert.equal(kindForStatus(504), 'unavailable');
  assert.equal(kindForStatus(418), 'unavailable');
});

test('ошибки транспорта: статус и вид сохраняются', async () => {
  for (const [status, kind] of [[401, 'session'], [422, 'offtopic'], [503, 'unavailable']]) {
    const fetchImpl = fakeFetch({ 'POST /api/sendMessage': { status } });
    const transport = createHttpTransport({ apiBase: '/api', fetchImpl });
    await assert.rejects(transport.send('текст'), (error) => {
      assert.ok(error instanceof TransportError);
      assert.equal(error.kind, kind);
      assert.equal(error.status, status);
      return true;
    });
  }
});

test('сеть недоступна — kind=offline', async () => {
  const fetchImpl = fakeFetch({ 'GET /api/whoami': new Error('network down') });
  const transport = createHttpTransport({ apiBase: '/api', fetchImpl });
  await assert.rejects(transport.whoami(), (error) => error instanceof TransportError && error.kind === 'offline');
});

test('ответ не protobuf — badReply, а не мусор в UI', async () => {
  const fetchImpl = fakeFetch({
    'POST /api/sendMessage': { status: 200, headers: { 'content-type': 'application/json' }, body: '{"text":"x"}' },
  });
  const transport = createHttpTransport({ apiBase: '/api', fetchImpl });
  await assert.rejects(transport.send('текст'), (error) => error.kind === 'badReply');
});

test('пустой адрес сервиса — ошибка конфигурации, а не тихий запрос', async () => {
  const transport = createHttpTransport({ apiBase: '', fetchImpl: undefined });
  const original = globalThis.fetch;
  globalThis.fetch = undefined;
  try {
    await assert.rejects(transport.whoami(), (error) => error.kind === 'config');
  } finally {
    globalThis.fetch = original;
  }
});
