import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const mime = (headers) => (headers?.split(';', 1)[0] ?? '').trim().toLowerCase();

export class HttpError extends Error {
  constructor(status) {
    super(`HTTP ${status}`);
    this.status = status;
  }
}

export async function readRequest(req, max) {
  if (Number(req.headers['content-length']) > max) throw new HttpError(413);
  const parts = [];
  let length = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > max) throw new HttpError(413);
    parts.push(chunk);
  }
  return Buffer.concat(parts, length);
}

export async function readResponse(response, max) {
  const parts = [];
  let length = 0;
  if (!response.body) return Buffer.alloc(0);
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > max) throw new HttpError(502);
    parts.push(chunk);
  }
  return Buffer.concat(parts, length);
}

export function abortOnClose(res) {
  const controller = new AbortController();
  res.once('close', () => controller.abort());
  return controller.signal;
}

export function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(value));
}

export function fail(res, error, fallback = 502) {
  if (res.destroyed) return;
  if (res.headersSent) return res.destroy();
  const status = error instanceof HttpError ? error.status : error?.name === 'TimeoutError' ? 504 : fallback;
  // Don't reflect upstream bodies, exception contents, or request data.
  res.writeHead(status, status === 413 ? { Connection: 'close' } : {}).end();
}

export async function requireMime(response, ...types) {
  if (!response.ok || !types.includes(mime(response.headers.get('content-type'))) || !response.body) {
    await response.body?.cancel();
    throw new HttpError(response.status === 429 ? 429 : 502);
  }
}

export async function streamMp3(response, res, signal) {
  await requireMime(response, 'audio/mpeg', 'audio/mp3');
  const source = Readable.fromWeb(response.body, { signal });
  const chunks = source.iterator({ destroyOnReturn: false });
  const max = 4 * 1024 * 1024;
  let bytes = 0;
  try {
    const first = await chunks.next();
    if (first.done || !first.value.length || first.value.length > max) throw new HttpError(502);
    bytes = first.value.length;
    res.writeHead(200, { 'Content-Type': 'audio/mpeg' });
    await pipeline(async function* () {
      yield first.value;
      for await (const chunk of chunks) {
        bytes += chunk.length;
        if (bytes > max) throw new HttpError(502);
        yield chunk;
      }
    }, res, { signal });
  } finally {
    source.destroy();
  }
}
