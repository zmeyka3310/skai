#!/usr/bin/env node
/**
 * Локальный стенд для демо: поднимает двойника Dsh и классификатора,
 * собранный middleware, статику демо-страницы и проксирует /api → middleware,
 * чтобы cookie сессии была same-origin (как за Traefik в compose.yml).
 *
 * Двойники — только для разработки: сеть и ключи моделей не нужны (10-TESTING §1).
 *
 *   npm run build --prefix ../middleware   # нужен .output/server/index.mjs
 *   node dev/run.mjs
 */

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { request } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';

import { encodeIngressHistory, encodeIngressMessage } from '../src/proto.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const clientDir = resolve(here, '..');
const repoDir = resolve(clientDir, '..');
const middlewareDir = join(repoDir, 'middleware');
const PROTOBUF = 'application/x-protobuf';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  '.mp4': 'video/mp4',
};

async function freePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((done) => server.close(done));
  return port;
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

/** DshMessage{ message=1, category=2, uid=3 } → байты вложенного IngressMessage + uid. */
function parseDshMessage(bytes) {
  let pos = 0;
  let message = null;
  let uid = '';
  // uid — uint64: обычный Number теряет младшие биты, читаем BigInt
  const varintBig = () => {
    let value = 0n;
    let scale = 1n;
    for (let i = 0; i < 10; i += 1) {
      const byte = bytes[pos++];
      value += BigInt(byte & 0x7f) * scale;
      if ((byte & 0x80) === 0) return value;
      scale *= 128n;
    }
    throw new Error('bad varint');
  };
  const varint = () => {
    let value = 0;
    let scale = 1;
    for (let i = 0; i < 10; i += 1) {
      const byte = bytes[pos++];
      value += (byte & 0x7f) * scale;
      if ((byte & 0x80) === 0) return value;
      scale *= 128;
    }
    throw new Error('bad varint');
  };
  while (pos < bytes.length) {
    const tag = varint();
    const field = Math.floor(tag / 8);
    const wire = tag % 8;
    if (field === 1 && wire === 2) {
      const length = varint();
      message = bytes.subarray(pos, pos + length);
      pos += length;
      continue;
    }
    if (field === 3 && wire === 0) {
      uid = varintBig().toString();
      continue;
    }
    if (wire === 0) varint();
    else if (wire === 2) pos += varint();
    else if (wire === 1) pos += 8;
    else if (wire === 5) pos += 4;
    else throw new Error('bad wire type');
  }
  if (!message) throw new Error('no message field');
  return { message, uid };
}

function reply(text) {
  return { status: 200, headers: { 'content-type': PROTOBUF }, body: Buffer.from(encodeIngressMessage({ text, client: false })) };
}

/** Двойник Dsh: история и ответ помощника по простым правилам. */
function dshAnswer(text) {
  const t = text.toLowerCase();
  if (/(адрес|улиц|проспект|шоссе|\d)/.test(t)) {
    return 'Проверил адрес: дом подключён по оптике. Доступны тарифы 100, 400 и 1000 Мбит/с — покажу условия, когда скажете, что важнее: цена или скорость.';
  }
  if (/(роутер|wi-?fi|вай-?фай)/.test(t)) {
    return 'Назовите модель роутера (или пришлите фото наклейки) — проверю, потянет ли он выбранную скорость по кабелю и по Wi-Fi.';
  }
  if (/(тариф|цена|стои|сколько|скорост)/.test(t)) {
    return 'Тарифы по вашему дому: 100 Мбит/с — 325 ₽, 400 Мбит/с — 575 ₽, 1000 Мбит/с — 540 ₽ в месяц. Скажите, сколько человек в квартире и что смотрите, — подскажу, что хватит.';
  }
  if (/(привет|здравств)/.test(t)) return 'Здравствуйте! Подскажу тариф по вашему адресу и проверю роутер. С чего начнём?';
  return 'Уточните, пожалуйста: вас интересует подключение по адресу, выбор тарифа или поддержка?';
}

async function startUpstream() {
  // история хранится по uid: новая сессия (команда /new) начинает диалог с чистого листа
  const state = { history: new Map(), last: null };
  const historyFor = (uid) => state.history.get(uid || 'default') ?? [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/history') {
      const uid = url.searchParams.get('uid') || 'default';
      res.writeHead(200, { 'content-type': PROTOBUF }).end(Buffer.from(encodeIngressHistory(historyFor(uid))));
      return;
    }
    if (url.pathname === '/sendMessage') {
      const body = await readBody(req);
      const message = { text: '' };
      let uid = 'default';
      // текст клиента: поле 1, wire 2 — читаем минимально, чтобы ответить по смыслу
      try {
        const { decodeIngressMessage } = await import('../src/proto.js');
        const parsed = parseDshMessage(new Uint8Array(body));
        uid = parsed.uid || uid;
        Object.assign(message, decodeIngressMessage(parsed.message));
      } catch {
        /* пустой текст — ответим общим текстом */
      }
      state.last = {
        text: message.text,
        mediaBytes: message.media?.length ?? 0,
        jpeg: !!message.media && message.media[0] === 0xff && message.media[1] === 0xd8 && message.media[2] === 0xff,
        uid,
      };
      // небольшая пауза, чтобы в демо был виден индикатор «думаю»
      await new Promise((done) => setTimeout(done, 350));
      const history = state.history.get(uid) ?? [];
      state.history.set(uid, history);
      history.push({ text: message.text, client: true });
      const answer = dshAnswer(message.text || '');
      history.push({ text: answer, client: false });
      const { status, headers, body: out } = reply(answer);
      res.writeHead(status, headers).end(out);
      return;
    }
    if (url.pathname === '/__debug/last') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ last: state.last }));
      return;
    }
    if (url.pathname === '/api/alpha/decisions') {
      await readBody(req);
      // формат OpenRouter Decisions API: category — объект { type, choice }
      res.writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ answers: { category: { type: 'choice', choice: 'SALES' } } }));
      return;
    }
    res.writeHead(404).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, url: `http://127.0.0.1:${server.address().port}`, state };
}

async function startStatic(middlewarePort, upstreamPort) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');

    if (url.pathname === '/__debug/last') {
      const probe = request({ host: '127.0.0.1', port: upstreamPort, path: '/__debug/last', method: 'GET' }, (answer) => {
        res.writeHead(answer.statusCode, answer.headers);
        answer.pipe(res);
      });
      probe.on('error', () => res.writeHead(502).end());
      probe.end();
      return;
    }

    if (url.pathname.startsWith('/api/')) {
      const target = url.pathname.slice(4) + url.search;
      const body = ['GET', 'HEAD'].includes(req.method) ? undefined : await readBody(req);
      const upstream = request(
        { host: '127.0.0.1', port: middlewarePort, path: target, method: req.method, headers: { ...req.headers, host: '127.0.0.1' } },
        (answer) => {
          res.writeHead(answer.statusCode, answer.headers);
          answer.pipe(res);
        },
      );
      upstream.on('error', () => res.writeHead(502).end());
      if (body) upstream.end(body);
      else upstream.end();
      return;
    }

    const rel = url.pathname === '/' ? '/index.html' : url.pathname;
    const file = normalize(rel).replace(/^(\.\.[/\\])+/, '');
    // Стенд отдаёт демо-сборку (dist-demo); прод-образ собирается без демо-движка.
    const candidates = [
      join(clientDir, 'site', file),
      join(clientDir, 'dist-demo', file),
      join(clientDir, 'dist', file),
      join(clientDir, 'site', 'index.html'),
    ];
    for (const candidate of candidates) {
      try {
        const data = await readFile(candidate);
        const headers = { 'content-type': MIME[extname(candidate)] || 'application/octet-stream' };
        // стенд живёт пересборками: браузер не должен держать старый бандл
        if (['.html', '.js', '.css'].includes(extname(candidate))) headers['cache-control'] = 'no-store';
        res.writeHead(200, headers).end(data);
        return;
      } catch {
        /* пробуем следующий путь */
      }
    }
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not found');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

async function main() {
  let entry;
  try {
    await readFile(join(middlewareDir, '.output/server/index.mjs'));
    entry = join(middlewareDir, '.output/server/index.mjs');
  } catch {
    console.error('Сначала соберите middleware:  cd middleware && npm ci && npm run build');
    process.exit(1);
  }

  const upstream = await startUpstream();
  const sessionDir = await mkdtemp(join(tmpdir(), 'skai-demo-sessions-'));
  const middlewarePort = await freePort();

  const app = spawn(process.execPath, [entry], {
    cwd: middlewareDir,
    env: {
      PATH: process.env.PATH,
      NODE_ENV: 'production',
      NITRO_HOST: '127.0.0.1',
      NITRO_PORT: String(middlewarePort),
      MIDDLEWARE_SESSION_DIR: sessionDir,
      MIDDLEWARE_COOKIE_SECURE: 'false',
      DSH_BASE_URL: upstream.url,
      DSH_API_TOKEN: 'dev-token',
      DSH_SEND_TIMEOUT_MS: '15000',
      OPENROUTER_API_KEY: 'dev-key',
      OPENROUTER_DECISIONS_URL: `${upstream.url}/api/alpha/decisions`,
      SKAI_LIVE_CHAT_PHOTOS: '1',
    },
    stdio: ['ignore', 'inherit', 'inherit'],
  });

  const stop = async () => {
    upstream.server.close();
    if (app.exitCode === null && app.signalCode === null) {
      const done = once(app, 'exit');
      app.kill('SIGTERM');
      await done;
    }
    await rm(sessionDir, { recursive: true, force: true });
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  // ждём готовности middleware
  for (let i = 0; i < 100; i += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${middlewarePort}/whoami`, { method: 'GET' });
      if (response.status === 204 || response.status === 200) break;
    } catch {
      /* ещё стартует */
    }
    await new Promise((done) => setTimeout(done, 100));
  }

  const site = await startStatic(middlewarePort, Number(new URL(upstream.url).port));
  console.log(`\nSKAI demo: ${site.url}\n  middleware : http://127.0.0.1:${middlewarePort}\n  mock Dsh   : ${upstream.url}\n  сессии     : ${sessionDir}\n  остановить : Ctrl+C\n`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
