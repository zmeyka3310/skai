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

export function buildState(history: IngressMessage[], latest: IngressMessage): string[] {
  const previous = history.slice(-2).map((message) => `${message.client ? 'Client' : 'Dsh'}: ${message.text}`);
  return [...previous, `(LAST) Client: ${latest.text}`];
}
