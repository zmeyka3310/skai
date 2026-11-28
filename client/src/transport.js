/**
 * Транспорт клиента → middleware по контракту `entities.proto`.
 *
 *   GET  {base}/whoami        — сессия: middleware выдаёт HttpOnly-cookie `token`
 *   GET  {base}/whoami?reset=1 — удалить текущий токен и выдать новый (команда `/new`)
 *   GET  {base}/history       — бинарный IngressHistory (в ответе DshHistory, uid игнорируется)
 *   POST {base}/sendMessage   — бинарный IngressMessage{client:true} → бинарный IngressMessage
 *
 * Ошибки middleware отдаёт HTTP-статусом без тела, поэтому они переводятся в
 * стабильные виды (`kind`), а пользовательский текст берётся из локализации.
 * Cookie — HttpOnly и SameSite=Strict: запросы идут с `credentials: 'include'` и
 * только на том origin, где смонтирован middleware.
 *
 * У каждого запроса есть таймаут: зависший прокси не должен оставлять интерфейс
 * в состоянии «вечной загрузки» ([07 §1]).
 * Отправку клиент не повторяет сам: middleware тоже никогда не ретраит `sendMessage`,
 * а повторный POST без идентификатора хода (D4) рискует создать дубль.
 */

import { decodeIngressHistory, decodeIngressMessage, encodeIngressMessage } from './proto.js';

const PROTOBUF = 'application/x-protobuf';

export const DEFAULT_TIMEOUTS = { whoami: 10_000, history: 10_000, send: 60_000 };

export class TransportError extends Error {
  constructor(kind, status = 0, cause) {
    super(`${kind}${status ? ` (HTTP ${status})` : ''}`);
    this.name = 'TransportError';
    this.kind = kind;
    this.status = status;
    if (cause) this.cause = cause;
  }
}

/** HTTP-статус → вид ошибки. Тексты и признак повтора живут в локализации. */
export function kindForStatus(status) {
  if (status === 401) return 'session';
  if (status === 422) return 'offtopic';
  if (status === 409) return 'photoNotSupported';
  if (status === 400 || status === 413 || status === 415) return 'input';
  if (status === 502 || status === 503 || status === 504) return 'unavailable';
  return 'unavailable';
}

/**
 * Прото-ответ должен быть текстом. Ответ другого типа (например, `DshMessage`)
 * технически декодируется как protobuf, но даёт мусор: заменяющие символы и
 * управляющие байты. Такой ответ лучше показать как ошибку, чем как «текст модели».
 */
export function looksLikeReplyText(text) {
  if (!text) return true;
  if (text.includes('\uFFFD')) return false;
  return !/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(text);
}

export function createHttpTransport({ apiBase = '/api', fetchImpl, timeouts = {} } = {}) {
  const base = String(apiBase || '').replace(/\/+$/, '');
  const limits = { ...DEFAULT_TIMEOUTS, ...timeouts };

  const request = async (path, init, timeout) => {
    const doFetch = fetchImpl || globalThis.fetch;
    if (typeof doFetch !== 'function') throw new TransportError('config');

    const signal =
      init?.signal ||
      (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(timeout)
        : undefined);

    try {
      return await doFetch(`${base}${path}`, { credentials: 'include', ...init, signal });
    } catch (cause) {
      const aborted = cause?.name === 'TimeoutError' || cause?.name === 'AbortError';
      throw new TransportError(aborted ? 'unavailable' : 'offline', 0, cause);
    }
  };

  return {
    /** Выдаёт/продлевает сессию и читает возможности сервиса. */
    async whoami() {
      const response = await request('/whoami', { method: 'GET' }, limits.whoami);
      if (!response.ok) throw new TransportError(kindForStatus(response.status), response.status);
      return { photos: response.headers.get('x-skai-chat-photos') === '1' };
    },

    /** Новый диалог: middleware отзывает токен и выдаёт новый (cookie HttpOnly,
     *  поэтому удалить её из JS нельзя — сброс делает сервер). */
    async reset() {
      const response = await request('/whoami?reset=1', { method: 'GET' }, limits.whoami);
      if (!response.ok) throw new TransportError(kindForStatus(response.status), response.status);
      return true;
    },

    /** История диалога (oldest-first). */
    async history() {
      const response = await request('/history', { method: 'GET' }, limits.history);
      if (!response.ok) throw new TransportError(kindForStatus(response.status), response.status);
      const bytes = new Uint8Array(await response.arrayBuffer());
      try {
        return decodeIngressHistory(bytes);
      } catch (cause) {
        throw new TransportError('badReply', response.status, cause);
      }
    },

    /** Отправка сообщения; возвращает ответ помощника. Повтор — только по решению пользователя. */
    async send(text, media) {
      const response = await request(
        '/sendMessage',
        {
          method: 'POST',
          headers: { 'content-type': PROTOBUF, accept: PROTOBUF },
          body: encodeIngressMessage({ text, client: true, media }),
        },
        limits.send,
      );
      if (response.status === 204) return { text: '' };
      if (!response.ok) throw new TransportError(kindForStatus(response.status), response.status);

      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('protobuf')) throw new TransportError('badReply', response.status);
      const bytes = new Uint8Array(await response.arrayBuffer());

      let reply;
      try {
        reply = decodeIngressMessage(bytes);
      } catch (cause) {
        throw new TransportError('badReply', response.status, cause);
      }
      if (!looksLikeReplyText(reply.text)) throw new TransportError('badReply', response.status);
      return reply;
    },
  };
}
