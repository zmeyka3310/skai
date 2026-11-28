import { createError, getHeader, type H3Event } from 'h3';
import { ingressMessage, isProtobuf } from './proto';

export interface IngressMessage {
  text: string;
  client: boolean;
  media?: Uint8Array;
}

const bodyLimit = 2 * 1024 * 1024;
const textLimit = 16_000;

export async function readClientMessage(event: H3Event): Promise<IngressMessage> {
  if (!isProtobuf(getHeader(event, 'content-type'))) {
    throw createError({ statusCode: 415, statusMessage: 'Expected Protocol Buffers' });
  }
  const tooLarge = () => createError({ statusCode: 413, statusMessage: 'Message body too large' });
  if (Number(getHeader(event, 'content-length')) > bodyLimit) throw tooLarge();

  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of event.node.req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > bodyLimit) throw tooLarge();
    chunks.push(chunk);
  }

  let message: IngressMessage;
  try {
    message = ingressMessage.decode(Buffer.concat(chunks, length)) as unknown as IngressMessage;
  } catch {
    throw createError({ statusCode: 400, statusMessage: 'Invalid protobuf message' });
  }
  if (!message.client || message.text.length > textLimit || (!message.text.trim() && !message.media?.length)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid Client message' });
  }
  return { text: message.text, client: true, ...(Object.hasOwn(message, 'media') ? { media: message.media } : {}) };
}

const greeting = /^\s*(привет\p{L}*|здравствуй(те)?|добр\p{L}+ (утр\p{L}*|день|дня|вечер\p{L}*)|хай|hello|hi)(?!\p{L})/iu;
const greetingWords = 3;

/** A greeting on its own ("привет", "доброго утречка!"), not a greeting followed by a request. */
export const isBareGreeting = (text: string): boolean =>
  greeting.test(text) && text.replace(/[^\p{L}\s]/gu, "").trim().split(/\s+/).filter(Boolean).length <= greetingWords;

/** A question about the dialogue itself is not off-topic. */
const meta =
  /(что|о ч[её]м).{0,30}(говорил|сказал|спрашивал|писал)|(ранее|выше|до этого|повтори)|(я|мы)\s+(тебе|вам)?\s*(уже|же)\s*(написал|сказал|говорил|отправлял|уточнял)|(уже|же)\s+(написал|сказал|говорил|отправлял)/iu;

export const isMetaQuestion = (text: string): boolean => meta.test(text);

/** A bare greeting never deserves an off-topic rejection. */
export const isGreeting = (text: string): boolean => greeting.test(text);

const historyWindow = (() => {
  const value = Number(process.env.MIDDLEWARE_HISTORY_WINDOW ?? 10);
  return Number.isInteger(value) && value >= 1 && value <= 50 ? value : 10;
})();

export function buildState(history: IngressMessage[], latest: IngressMessage): string[] {
  const previous = history
    .slice(-historyWindow)
    .map((message) => `${message.client ? 'Client' : 'Dsh'}: ${message.text}`);
  return [...previous, `(LAST) Client: ${latest.text}`];
}
