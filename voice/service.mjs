import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { abortOnClose, fail, HttpError, json, mime, readRequest, readResponse, requireMime, streamMp3 } from './http.mjs';
import { isWav, maxWav } from './wav.mjs';

const openRouter = 'https://openrouter.ai/api/v1';
const maxTextBytes = 6000;

export function voiceServer({ key, token, base = openRouter, fetcher = fetch }) {
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error('Invalid voice API token');
  const expected = Buffer.from(token, 'hex');
  let active = 0;
  return createServer({ requestTimeout: 20_000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.method === 'GET' && req.url === '/health') return res.writeHead(204).end();
    if (req.method !== 'POST' || !['/transcribe', '/speak'].includes(req.url)) return res.writeHead(404).end();
    const supplied = /^Bearer ([a-f0-9]{64})$/i.exec(req.headers.authorization ?? '')?.[1];
    if (!supplied || !timingSafeEqual(expected, Buffer.from(supplied, 'hex'))) {
      return res.writeHead(401, { 'WWW-Authenticate': 'Bearer', Connection: 'close' }).end();
    }
    if (active >= 4) return res.writeHead(429).end();
    active++;
    const closed = abortOnClose(res);
    try {
      const call = (path, payload, timeout) => fetcher(`${base}${path}`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.any([closed, AbortSignal.timeout(timeout)]),
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (req.url === '/transcribe') {
        if (mime(req.headers['content-type']) !== 'audio/wav') throw new HttpError(415);
        const audio = await readRequest(req, maxWav);
        if (!isWav(audio)) throw new HttpError(400);
        const response = await call('/audio/transcriptions', {
          model: 'openai/whisper-1', input_audio: { data: audio.toString('base64'), format: 'wav' },
          language: 'ru', temperature: 0, response_format: 'verbose_json',
        }, 20_000);
        await requireMime(response, 'application/json');
        const value = JSON.parse(await readResponse(response, 128 * 1024));
        if (typeof value?.text !== 'string') throw new HttpError(502);
        const text = value.text.trim();
        if (!/[\p{L}\p{N}]/u.test(text) || Buffer.byteLength(text) > maxTextBytes ||
            (typeof value.confidence === 'number' && value.confidence < 0.5)) {
          return res.writeHead(204).end();
        }
        return json(res, 200, { text });
      }

      if (mime(req.headers['content-type']) !== 'application/json') throw new HttpError(415);
      let value;
      try { value = JSON.parse(await readRequest(req, 12_000)); }
      catch (error) { throw error instanceof HttpError ? error : new HttpError(400); }
      const text = typeof value?.text === 'string' ? value.text.trim() : '';
      if (!text || Buffer.byteLength(text) > maxTextBytes) throw new HttpError(400);
      const response = await call('/audio/speech', {
        model: 'bytedance-seed/seed-tts-3-0', input: text, voice: 'multi_female_nadia_v3_uranus_bigtts',
        instructions: 'feminine, empathetic, expressive',
        response_format: 'mp3', output_delivery: 'stream',
      }, 45_000);
      await streamMp3(response, res, closed);
    } catch (error) {
      fail(res, error);
    } finally {
      active--;
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let key;
  let token;
  try {
    key = (process.env.OPENROUTER_API_KEY_FILE ? await readFile(process.env.OPENROUTER_API_KEY_FILE, 'utf8') :
      process.env.OPENROUTER_API_KEY)?.trim();
    token = (await readFile(process.env.VOICE_API_TOKEN_FILE, 'utf8')).trim();
  } catch {
    console.error('Could not read the OpenRouter key or VOICE_API_TOKEN_FILE.');
    process.exit(1);
  }
  if (!key || /\s/.test(key)) {
    console.error('Set OPENROUTER_API_KEY_FILE or OPENROUTER_API_KEY.');
    process.exit(1);
  }
  if (!/^[a-f0-9]{64}$/.test(token)) {
    console.error('VOICE_API_TOKEN_FILE must contain 64 lowercase hex characters.');
    process.exit(1);
  }
  voiceServer({ key, token }).listen(8080, '0.0.0.0', () => console.log('Skai voice listening on :8080'));
}
import { timingSafeEqual } from 'node:crypto';
