import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import protobuf from 'protobufjs';
import { abortOnClose, fail, HttpError, json, mime, readRequest, readResponse, requireMime, streamMp3 } from '../http.mjs';
import { isWav, maxWav } from '../wav.mjs';

const pb = 'application/x-protobuf';
const hour = 3_600_000;
const callLifetime = 20 * 60_000;
const uuid = /^[0-9a-f-]{36}$/;
const schema = await protobuf.load(fileURLToPath(new URL('../../entities.proto', import.meta.url)));
const message = schema.lookupType('IngressMessage');
const assets = new Map(await Promise.all([
  ['/', 'index.html', 'text/html; charset=utf-8'],
  ['/style.css', 'style.css', 'text/css; charset=utf-8'],
  ['/app.mjs', 'app.mjs', 'text/javascript; charset=utf-8'],
  ['/mascot.mjs', 'mascot.mjs', 'text/javascript; charset=utf-8'],
  ['/visual.mjs', 'visual.mjs', 'text/javascript; charset=utf-8'],
  ['/capture.mjs', 'capture.mjs', 'text/javascript; charset=utf-8'],
  ['/audio.mjs', 'audio.mjs', 'text/javascript; charset=utf-8'],
  ['/detector.mjs', 'detector.mjs', 'text/javascript; charset=utf-8'],
  ['/turns.mjs', 'turns.mjs', 'text/javascript; charset=utf-8'],
].map(async ([path, name, type]) => [path, { type, body: await readFile(new URL(`./public/${name}`, import.meta.url)) }])));
// Mascot artwork is optional; a missing clip must not take down the call UI.
await Promise.all([
  ['/lottie.js', './node_modules/lottie-web/build/player/lottie_light.min.js', 'text/javascript; charset=utf-8'],
  ...['mascot', 'mascot-think', 'mascot-quiet'].map(name => [`/${name}.json`, `../../client/src/${name}.json`, 'application/json']),
].map(async ([path, file, type]) => {
  try { assets.set(path, { type, body: await readFile(new URL(file, import.meta.url)) }); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}));

function baseUrl(value, { publicTarget = false } = {}) {
  const url = new URL(value);
  const allowHttp = url.protocol === 'http:' && (!publicTarget || url.origin === 'http://middleware:3000' ||
    ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname));
  if ((!allowHttp && url.protocol !== 'https:') || url.username || url.password || url.search || url.hash) {
    throw new Error('Invalid upstream URL');
  }
  return url.href.replace(/\/+$/, '');
}

function budget(limit, now) {
  const uses = [];
  return () => {
    const t = now();
    while (uses.length && uses[0] <= t - hour) uses.shift();
    if (uses.length >= limit) throw new HttpError(429);
    uses.push(t);
  };
}

function spokenText(text) {
  return text
    .replace(/!?\[([^\]\n]*)\]\(https?:\/\/[^)\n]+\)/gi, '$1')
    .replace(/https?:\/\/[^\s<>]+/gi, '')
    .replace(/<\/?[a-z][a-z0-9_-]*(?:\s[^>\n]*)?>|\[(?:\/)?(?:pause|long-pause|laugh|sigh|breath)\]/gi, '')
    .replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|>\s*)/gm, '')
    .replace(/[*`]/g, '')
    .replace(/\n{3,}/g, '\n\n').trim();
}

function interruptionNote(headers, spoken) {
  if (headers['x-speech-interrupt'] !== '1' || !spoken || spoken.marked || headers['x-interrupted-reply'] !== spoken.id) return '';
  const marker = '(INTERRUPT) ';
  if (!/^\d{1,7}$/.test(headers['x-played-ms'])) return marker;
  const elapsed = Number(headers['x-played-ms']);
  const words = spoken.text.split(/\s+/u);
  const duration = /^\d{1,7}$/.test(headers['x-duration-ms']) && Number(headers['x-duration-ms']);
  const fraction = Math.min(1, duration ? elapsed / duration : elapsed / 1000 * 2.5 / words.length);
  const end = Math.floor(fraction * words.length);
  const excerpt = words.slice(Math.max(0, end - 10), end).join(' ');
  return `${marker}[Воспроизведено ${duration ? '' : 'примерно '}${Math.round(fraction * 100)}%. ${excerpt ? `Примерно до слов: «${excerpt}».` : 'До конца первого слова.'}]\n`;
}

export function demoServer({ origin, basePath = '', middlewareUrl, voiceUrl, voiceToken, fetcher = fetch, now = Date.now, trace,
  callLimit = 12, requestLimit = 120, turnLimit = 16 }) {
  const local = new URL(origin);
  if (local.origin !== origin || !(local.protocol === 'https:' || (local.protocol === 'http:' && local.hostname === '127.0.0.1'))) {
    throw new Error('Invalid demo origin');
  }
  if (basePath && !/^\/[a-z0-9-]+$/.test(basePath)) throw new Error('Invalid demo base path');
  if (!/^[a-f0-9]{64}$/.test(voiceToken)) throw new Error('Invalid voice API token');
  const voiceAuth = { Authorization: `Bearer ${voiceToken}` };
  const middleware = baseUrl(middlewareUrl, { publicTarget: true });
  const voice = baseUrl(voiceUrl);
  const calls = new Map();
  const takeCall = budget(callLimit, now);
  const takeVoice = budget(requestLimit, now);
  let opening = 0;
  let callSequence = 0;

  const disconnect = (id, call) => {
    calls.delete(id);
    call.controller.abort();
  };
  const expire = () => {
    const time = now();
    for (const [id, call] of calls) if (call.expires <= time) disconnect(id, call);
  };
  const timer = setInterval(expire, 30_000).unref();

  const server = createServer({ requestTimeout: 20_000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'microphone=(self), camera=()');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; media-src blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    if (req.headers.host !== local.host) return res.writeHead(403).end();
    const [pathname, ...query] = req.url.split('?');
    if (basePath && pathname === basePath && req.method === 'GET') {
      const search = query.length ? `?${query.join('?')}` : '';
      return res.writeHead(308, { Location: `${basePath}/${search}` }).end();
    }
    if (!pathname.startsWith(`${basePath}/`)) return res.writeHead(404).end();
    const path = pathname.slice(basePath.length);
    if (req.method === 'GET') {
      const asset = assets.get(path);
      if (asset) return res.writeHead(200, { 'Content-Type': asset.type }).end(asset.body);
    }
    const endpoint = `${req.method} ${path}`;
    if (!['POST /api/call', 'DELETE /api/call', 'POST /api/turn', 'POST /api/speech'].includes(endpoint)) {
      return res.writeHead(404).end();
    }
    if (req.headers.origin !== origin || ![undefined, 'same-origin', 'none'].includes(req.headers['sec-fetch-site'])) {
      return res.writeHead(403).end();
    }
    if (endpoint !== 'POST /api/turn' && (Number(req.headers['content-length']) > 0 || req.headers['transfer-encoding'])) {
      return res.writeHead(400, { Connection: 'close' }).end();
    }

    const closed = abortOnClose(res);
    const request = (url, options, signals, timeout) => fetcher(url, {
      ...options, redirect: 'error', signal: AbortSignal.any([...signals, AbortSignal.timeout(timeout)]),
    });
    try {
      expire();
      if (endpoint === 'POST /api/call') {
        if (calls.size + opening >= 4) throw new HttpError(429);
        takeCall();
        opening++;
        try {
          const response = await request(`${middleware}/whoami`, { headers: { Accept: pb } }, [closed], 10_000);
          await response.body?.cancel();
          const cookie = response.headers.getSetCookie().map((value) => /^token=[A-Za-z0-9_-]+(?=;|$)/.exec(value)?.[0]).find(Boolean);
          if (response.status !== 204 || !cookie) throw new HttpError(502);
          if (closed.aborted) return;
          const id = randomUUID();
          const expires = now() + callLifetime;
          calls.set(id, { cookie, expires, sequence: ++callSequence, turns: 0, controller: new AbortController() });
          return json(res, 201, { callId: id, expiresAt: expires });
        } finally {
          opening--;
        }
      }

      const id = req.headers['x-call-id'];
      const call = typeof id === 'string' && uuid.test(id) && calls.get(id);
      if (!call) throw new HttpError(404);
      if (endpoint === 'DELETE /api/call') {
        disconnect(id, call);
        return res.writeHead(204).end();
      }

      const callSignal = call.controller.signal;
      const log = (stage, text, extra) => trace?.({ call: call.sequence, turn: call.turns, stage, text, ...extra });
      if (endpoint === 'POST /api/turn') {
        if (call.busy) throw new HttpError(409);
        if (call.deliveryUnknown) throw new HttpError(410);
        if (call.turns >= turnLimit) throw new HttpError(429);
        if (mime(req.headers['content-type']) !== 'audio/wav') throw new HttpError(415);
        call.busy = true;
        try {
          const audio = await readRequest(req, maxWav);
          if (!isWav(audio)) throw new HttpError(400);
          takeVoice();
          call.turns++;
          call.pending = undefined;
          call.speech?.abort();

          const transcribed = await request(`${voice}/transcribe`, {
            method: 'POST', headers: { ...voiceAuth, 'Content-Type': 'audio/wav' }, body: audio,
          }, [closed, callSignal], 25_000);
          if (transcribed.status === 204) return res.writeHead(204).end();
          if (transcribed.status === 504) { await transcribed.body?.cancel(); throw new HttpError(504); }
          await requireMime(transcribed, 'application/json');
          const value = JSON.parse(await readResponse(transcribed, 16_000));
          if (typeof value?.text !== 'string' || !value.text.trim() || Buffer.byteLength(value.text) > 6000) throw new HttpError(502);
          log('recognized', value.text);

          // Once submitted, dropping the browser response must not unlock a concurrent chat send.
          if (closed.aborted || callSignal.aborted) return;
          // After dispatch, assume the chat may have run unless middleware explicitly rejected
          // it before forwarding or we successfully received its complete protobuf reply.
          call.deliveryUnknown = true;
          const prefix = interruptionNote(req.headers, call.lastSpoken);
          const input = prefix + value.text.trim();
          log('agent_input', input, { interrupt_context: prefix || null });
          const sent = await request(`${middleware}/sendMessage`, {
            method: 'POST', headers: { 'Content-Type': pb, Accept: pb, Cookie: call.cookie, 'X-Skai-Channel': 'voice' },
            body: message.encode({ text: input, client: true }).finish(),
          }, [callSignal], 175_000);
          if ([401, 422, 429, 504].includes(sent.status)) {
            await sent.body?.cancel();
            if (sent.status === 401) disconnect(id, call);
            if (sent.status === 422) call.deliveryUnknown = false;
            throw new HttpError(sent.status);
          }
          await requireMime(sent, pb, 'application/protobuf');
          const reply = message.decode(await readResponse(sent, 24_000));
          if (reply.client || typeof reply.text !== 'string' || !reply.text.trim()) throw new HttpError(502);
          log('agent_response', reply.text);
          call.deliveryUnknown = false;
          if (prefix) call.lastSpoken.marked = true;
          const text = spokenText(reply.text);
          if (!text || Buffer.byteLength(text) > 6000) throw new HttpError(502);
          if (closed.aborted || callSignal.aborted) return;
          const replyId = randomUUID();
          call.pending = { id: replyId, text };
          return json(res, 200, { replyId });
        } finally {
          call.busy = false;
        }
      }

      if (call.busy || call.speech || !call.pending || req.headers['x-reply-id'] !== call.pending.id) throw new HttpError(409);
      takeVoice();
      const { text } = call.pending;
      call.lastSpoken = call.pending;
      call.pending = undefined;
      const speech = new AbortController();
      call.speech = speech;
      const signal = AbortSignal.any([closed, callSignal, speech.signal]);
      try {
        log('tts_input', text);
        const audio = await request(`${voice}/speak`, {
          method: 'POST', headers: { ...voiceAuth, 'Content-Type': 'application/json' }, body: JSON.stringify({ text }),
        }, [signal], 50_000);
        await streamMp3(audio, res, signal);
      } finally {
        call.speech = undefined;
      }
    } catch (error) {
      fail(res, error);
    }
  });
  server.on('close', () => {
    clearInterval(timer);
    for (const [id, call] of calls) disconnect(id, call);
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.DEMO_PORT ?? 3040);
  try {
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error();
    const origin = process.env.DEMO_ORIGIN ?? `http://127.0.0.1:${port}`;
    const basePath = process.env.DEMO_BASE_PATH ?? '';
    const voiceToken = (await readFile(process.env.VOICE_API_TOKEN_FILE, 'utf8')).trim();
    demoServer({
      origin, basePath, voiceToken, middlewareUrl: process.env.MIDDLEWARE_URL ?? 'https://skai.hudalla.dev/api',
      voiceUrl: process.env.VOICE_URL ?? 'http://voice:8080',
      trace: process.env.VOICE_DEMO_TRACE === '1' ? event => console.log(JSON.stringify(event)) : undefined,
    }).listen(port, process.env.DEMO_HOST ?? '127.0.0.1', () => console.log(`Skai voice demo: ${origin}${basePath}/`));
  } catch {
    console.error('Invalid demo origin, port, base path, upstream URL, or VOICE_API_TOKEN_FILE configuration.');
    process.exit(1);
  }
}
