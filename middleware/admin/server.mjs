import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import protobuf from 'protobufjs';

const live = 'https://skai.hudalla.dev';
try {
  process.loadEnvFile(fileURLToPath(new URL('./.env', import.meta.url)));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
const port = Number(process.env.ADMIN_PORT ?? 3030);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('ADMIN_PORT must be between 1 and 65535.');
const host = `127.0.0.1:${port}`;
const local = `http://${host}`;
const token = process.env.DOZZLE_TOKEN;
const schema = await protobuf.load(fileURLToPath(new URL('../../entities.proto', import.meta.url)));
const message = schema.lookupType('IngressMessage');
const history = schema.lookupType('IngressHistory');
const page = await readFile(new URL('./index.html', import.meta.url));
const script = await readFile(new URL('./ui.js', import.meta.url));

const routes = {
  '/test/whoami': ['GET', '/api/whoami'],
  '/test/history': ['GET', '/api/history', history],
  '/test/sendMessage': ['POST', '/api/sendMessage', message],
};
let cookie;

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
}

async function readText(req) {
  const parts = [];
  let size = 0;
  for await (const part of req.iterator({ destroyOnReturn: false })) {
    size += part.length;
    if (size > 64 * 1024) return;
    parts.push(part);
  }
  return Buffer.concat(parts).toString('utf8').trim();
}

createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Reject DNS rebinding and requests made from other browser origins, including other ports.
  if (req.headers.host !== host ||
      (req.headers.origin && req.headers.origin !== local) ||
      ![undefined, 'same-origin', 'none'].includes(req.headers['sec-fetch-site'])) {
    return res.writeHead(403).end();
  }

  const controller = new AbortController();
  res.once('close', () => controller.abort());

  try {
    const url = new URL(req.url, local);
    if (url.origin !== local) return res.writeHead(400).end();
    const path = url.pathname;
    if (req.method === 'GET' && (path === '/' || path === '/ui.js')) {
      return res.writeHead(200, {
        'Content-Type': path === '/' ? 'text/html; charset=utf-8' : 'text/javascript; charset=utf-8',
        'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-src 'self'; frame-ancestors 'none'",
        'Referrer-Policy': 'no-referrer',
      }).end(path === '/' ? page : script);
    }
    if (path === '/dozzle' || path.startsWith('/dozzle/')) {
      if (req.method !== 'GET') return res.writeHead(405).end();
      if (!token) return res.writeHead(503, { 'Content-Type': 'text/plain' }).end('Set DOZZLE_TOKEN in admin/.env.');
      const upstream = await fetch(live + path + url.search, {
        headers: { 'X-Dozzle-Token': token, accept: req.headers.accept ?? '*/*' },
        redirect: 'manual', signal: controller.signal,
      });
      // Only allow Dozzle redirects back into its local proxy path.
      const location = upstream.headers.get('location');
      if (location && upstream.status >= 300 && upstream.status < 400) {
        const target = new URL(location, live + path);
        await upstream.body?.cancel();
        if (target.origin !== live || !target.pathname.startsWith('/dozzle/')) return res.writeHead(502).end();
        return res.writeHead(upstream.status, { Location: target.pathname + target.search }).end();
      }
      const type = upstream.headers.get('content-type');
      if (type) res.setHeader('Content-Type', type);
      res.writeHead(upstream.status);
      if (upstream.body) await pipeline(Readable.fromWeb(upstream.body), res);
      else res.end();
      return;
    }
    if (req.method !== 'POST') return res.writeHead(404).end();
    if (req.headers.origin !== local) return res.writeHead(403).end();
    if (path === '/test/reset') {
      cookie = undefined;
      return json(res, 200, { session: 'reset' });
    }
    if (!Object.hasOwn(routes, path)) return res.writeHead(404).end();
    const [method, endpoint, codec] = routes[path];
    const headers = { accept: 'application/x-protobuf' };
    if (cookie) headers.cookie = cookie;
    let body;
    let requestBody;
    if (method === 'POST') {
      const text = await readText(req);
      if (text === undefined) return json(res, 413, { error: 'Message exceeds 64 KiB.' });
      if (!text) return json(res, 400, { error: 'Enter a message.' });
      headers['Content-Type'] = 'application/x-protobuf';
      requestBody = { text, client: true };
      body = message.encode(requestBody).finish();
    }

    const start = performance.now();
    const upstream = await fetch(live + endpoint, {
      method, headers, body, redirect: 'manual',
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(135_000)]),
    });
    if (path === '/test/whoami' && upstream.status === 204) {
      const match = upstream.headers.getSetCookie().map(value => /^token=[A-Za-z0-9_-]+(?=;|$)/.exec(value)).find(Boolean);
      if (match) cookie = match[0];
    }
    const result = { request: `${method} ${endpoint}`, requestBody, status: upstream.status, session: Boolean(cookie) };
    if (upstream.ok && codec) {
      const type = upstream.headers.get('content-type')?.split(';', 1)[0];
      if (type === 'application/x-protobuf' || type === 'application/protobuf') {
        const bytes = new Uint8Array(await upstream.arrayBuffer());
        try {
          result.body = codec.toObject(codec.decode(bytes), { defaults: true, bytes: String });
        } catch {
          result.error = 'The response could not be decoded against entities.proto.';
        }
      } else result.error = 'Expected a Protobuf response.';
    }
    if (!upstream.bodyUsed) await upstream.body?.cancel();
    result.elapsedMs = Math.round(performance.now() - start);
    return json(res, 200, result);
  } catch {
    if (!res.headersSent && !res.destroyed) json(res, 502, { error: 'The live service could not be reached or the request timed out.' });
    else res.destroy();
  }
}).listen(port, '127.0.0.1', () => console.log(`Skai admin: ${local}`));
