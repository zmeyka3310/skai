import { createError, send, sendNoContent, setResponseHeader, setResponseStatus, type H3Event } from 'h3';
import { ofetch } from 'ofetch';
import { elapsedMs, type Debug } from './debug';
import type { Category } from './decision';
import type { IngressMessage } from './messages';
import { dshHistory, dshMessage, ingressMessage, isProtobuf, protobufContentType } from './proto';

interface SendMessage {
  message: IngressMessage;
  category: Exclude<Category, 'ABUSE'>;
  uid: string;
  channel?: 'chat' | 'voice';
  turn?: { current: string; previous?: string };
}

async function requestDsh(path: 'history' | 'sendMessage', uid: string, debug: Debug, body?: SendMessage) {
  const base = process.env.DSH_BASE_URL;
  if (!base) {
    debug('dsh.error', { operation: path, reason: 'missing_base_url' });
    throw createError({ statusCode: 503, statusMessage: 'Dsh is not configured' });
  }
  const timeout = body ? Number(process.env.DSH_SEND_TIMEOUT_MS ?? 120_000) : 10_000;
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 600_000) {
    debug('dsh.error', { operation: path, reason: 'invalid_timeout' });
    throw createError({ statusCode: 503, statusMessage: 'Invalid Dsh timeout configuration' });
  }
  let url: URL;
  try {
    url = new URL(`${base.replace(/\/+$/, '')}/${path}`);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw new Error('Invalid base URL');
    }
  } catch {
    debug('dsh.error', { operation: path, reason: 'invalid_base_url' });
    throw createError({ statusCode: 503, statusMessage: 'Invalid Dsh base URL' });
  }

  const signal = AbortSignal.timeout(timeout);
  const serviceToken = process.env.DSH_API_TOKEN;
  const headers: Record<string, string> = { accept: protobufContentType };
  if (body) headers['content-type'] = protobufContentType;
  if (body?.channel === 'voice') headers['x-skai-channel'] = 'voice';
  if (body?.turn) {
    headers['x-skai-turn'] = body.turn.current;
    if (body.turn.previous) headers['x-skai-previous-turn'] = body.turn.previous;
  }
  if (serviceToken) headers.authorization = `Bearer ${serviceToken}`;
  const started = performance.now();
  debug('dsh.start', { operation: path, timeoutMs: timeout });
  try {
    const response = await ofetch.raw<ArrayBuffer, 'arrayBuffer'>(url.toString(), {
      method: body ? 'POST' : 'GET',
      query: body ? undefined : { uid },
      body: body ? Buffer.from(dshMessage.encode(dshMessage.fromObject(body)).finish()) : undefined,
      headers,
      retry: false,
      redirect: 'error',
      ignoreResponseError: true,
      responseType: 'arrayBuffer',
      signal,
    });
    debug('dsh.finish', { operation: path, status: response.status, durationMs: elapsedMs(started) });
    return response;
  } catch {
    debug('dsh.error', { operation: path, timedOut: signal.aborted, durationMs: elapsedMs(started) });
    throw createError({
      statusCode: signal.aborted ? 504 : 502,
      statusMessage: signal.aborted ? 'Dsh timed out' : 'Dsh request failed',
    });
  }
}

export const getHistory = (uid: string, debug: Debug) => requestDsh('history', uid, debug);
export const sendMessage = (body: SendMessage, debug: Debug) => requestDsh('sendMessage', body.uid, debug, body);

function protobufBody(response: Awaited<ReturnType<typeof requestDsh>>): Buffer {
  if (!isProtobuf(response.headers.get('content-type'))) {
    throw createError({ statusCode: 502, statusMessage: 'Expected protobuf from Dsh' });
  }
  return response._data ? Buffer.from(response._data) : Buffer.alloc(0);
}

export function decodeHistory(response: Awaited<ReturnType<typeof getHistory>>): IngressMessage[] {
  if (!response.ok) throw createError({ statusCode: 502, statusMessage: 'Dsh history request failed' });
  const body = protobufBody(response);
  try {
    return (dshHistory.decode(body) as unknown as { history: IngressMessage[] }).history;
  } catch {
    throw createError({ statusCode: 502, statusMessage: 'Invalid Dsh history' });
  }
}

export function relay(event: H3Event, response: Awaited<ReturnType<typeof requestDsh>>) {
  if (!response.ok || response.status === 204 || response.status === 205) {
    return sendNoContent(event, response.status);
  }
  const body = protobufBody(response);
  setResponseStatus(event, response.status);
  setResponseHeader(event, 'content-type', protobufContentType);
  setResponseHeader(event, 'x-content-type-options', 'nosniff');
  return send(event, body);
}

export function replyText(response: Awaited<ReturnType<typeof sendMessage>>) {
  if (!response.ok || !response._data || !isProtobuf(response.headers.get('content-type'))) return '';
  try { return (ingressMessage.decode(Buffer.from(response._data)) as unknown as IngressMessage).text; }
  catch { return ''; }
}
