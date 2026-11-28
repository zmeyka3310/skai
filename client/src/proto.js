/**
 * Минимальный protobuf-кодек для `entities.proto` (IngressMessage / IngressHistory).
 *
 * Полноценная схема здесь не нужна: клиент умеет ровно две сущности из контракта,
 * поэтому кодек написан руками, без зависимостей и без кодогенерации — так он
 * проверяем тестами и не тянет в бандл protobufjs.
 *
 * Формы полей — из корневого `entities.proto`; менять их можно только вместе с proto.
 */

const utf8 = new TextEncoder();
const utf8d = new TextDecoder();

function varint(value) {
  const out = [];
  let v = value;
  while (v > 0x7f) {
    out.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  out.push(v);
  return out;
}

function key(field, wire) {
  return varint(field * 8 + wire);
}

function lengthDelimited(field, bytes) {
  return joinBytes([key(field, 2), varint(bytes.length), bytes]);
}

function joinBytes(parts) {
  const out = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

class Reader {
  constructor(bytes) {
    this.bytes = bytes;
    this.pos = 0;
  }

  hasMore() {
    return this.pos < this.bytes.length;
  }

  readVarint() {
    let result = 0;
    let shift = 1;
    for (let i = 0; i < 10; i += 1) {
      if (this.pos >= this.bytes.length) throw new Error('Truncated varint');
      const byte = this.bytes[this.pos];
      this.pos += 1;
      result += (byte & 0x7f) * shift;
      if ((byte & 0x80) === 0) return result;
      shift *= 128;
    }
    throw new Error('Varint too long');
  }

  readTag() {
    const tag = this.readVarint();
    return { field: Math.floor(tag / 8), wire: tag % 8 };
  }

  readBytes() {
    const length = this.readVarint();
    const end = this.pos + length;
    if (end > this.bytes.length) throw new Error('Truncated field');
    const slice = this.bytes.subarray(this.pos, end);
    this.pos = end;
    return slice;
  }

  skip(wire) {
    if (wire === 0) {
      this.readVarint();
      return;
    }
    if (wire === 1) {
      this.pos += 8;
      return;
    }
    if (wire === 2) {
      this.readBytes();
      return;
    }
    if (wire === 5) {
      this.pos += 4;
      return;
    }
    throw new Error(`Unsupported wire type ${wire}`);
  }
}

/**
 * IngressMessage → байты.
 * @param {{ text?: string, client?: boolean, media?: Uint8Array }} message
 */
export function encodeIngressMessage({ text = '', client = true, media } = {}) {
  const parts = [];
  if (text) parts.push(lengthDelimited(1, utf8.encode(text)));
  parts.push([0x10, client ? 1 : 0]);
  if (media?.length) parts.push(lengthDelimited(3, media));
  return joinBytes(parts);
}

/**
 * Байты → IngressMessage.
 * @param {Uint8Array} bytes
 * @returns {{ text: string, client: boolean, media?: Uint8Array }}
 */
export function decodeIngressMessage(bytes) {
  const reader = new Reader(bytes);
  const message = { text: '', client: false };

  while (reader.hasMore()) {
    const { field, wire } = reader.readTag();
    if (field === 1 && wire === 2) message.text = utf8d.decode(reader.readBytes());
    else if (field === 2 && wire === 0) message.client = reader.readVarint() !== 0;
    else if (field === 3 && wire === 2) message.media = reader.readBytes();
    else reader.skip(wire);
  }

  return message;
}

/**
 * Список IngressMessage → байты IngressHistory.
 * Нужен тестам и дев-фикстурам (сам клиент только читает историю).
 * @param {{ text?: string, client?: boolean, media?: Uint8Array }[]} messages
 */
export function encodeIngressHistory(messages = []) {
  return joinBytes(messages.map((message) => lengthDelimited(1, encodeIngressMessage(message))));
}

/**
 * Байты → список IngressMessage (IngressHistory; поле `uid` из DshHistory игнорируется).
 * @param {Uint8Array} bytes
 */
export function decodeIngressHistory(bytes) {
  const reader = new Reader(bytes);
  const history = [];

  while (reader.hasMore()) {
    const { field, wire } = reader.readTag();
    if (field === 1 && wire === 2) history.push(decodeIngressMessage(reader.readBytes()));
    else reader.skip(wire);
  }

  return history;
}
