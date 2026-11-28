/** Minimal protobuf codec for entities.proto (IngressMessage, DshMessage, DshHistory). */

export const CATEGORY = {
  0: "ABUSE",
  1: "END",
  2: "TECH_SUPPORT",
  3: "BILLING",
  4: "SALES",
  5: "HUMAN",
  // Channel override, not a topic: the wall sets it for voice calls; the topic is classified here.
  6: "VOICE",
};
export const CATEGORY_VALUE = Object.fromEntries(Object.entries(CATEGORY).map(([value, name]) => [name, Number(value)]));

function readVarint(buffer, offset) {
  let value = 0n;
  let shift = 0n;
  let index = offset;
  while (index < buffer.length) {
    const byte = buffer[index++];
    value |= BigInt(byte & 0x7f) << shift;
    shift += 7n;
    if ((byte & 0x80) === 0) return [value, index];
  }
  throw new Error("truncated varint");
}

function varint(value) {
  let remaining = BigInt(value);
  const bytes = [];
  do {
    let byte = Number(remaining & 0x7fn);
    remaining >>= 7n;
    if (remaining > 0n) byte |= 0x80;
    bytes.push(byte);
  } while (remaining > 0n);
  return Buffer.from(bytes);
}

function field(tag, wireType, payload) {
  return Buffer.concat([varint((tag << 3) | wireType), payload]);
}

function lengthDelimited(tag, value) {
  return field(tag, 2, Buffer.concat([varint(value.length), value]));
}

function readFields(buffer) {
  const fields = [];
  let index = 0;
  while (index < buffer.length) {
    let key;
    [key, index] = readVarint(buffer, index);
    const tag = Number(key >> 3n);
    const wireType = Number(key & 7n);
    if (wireType === 0) {
      let value;
      [value, index] = readVarint(buffer, index);
      fields.push({ tag, wireType, value });
    } else if (wireType === 2) {
      let length;
      [length, index] = readVarint(buffer, index);
      const end = index + Number(length);
      fields.push({ tag, wireType, value: buffer.subarray(index, end) });
      index = end;
    } else if (wireType === 5) {
      fields.push({ tag, wireType, value: buffer.subarray(index, index + 4) });
      index += 4;
    } else if (wireType === 1) {
      fields.push({ tag, wireType, value: buffer.subarray(index, index + 8) });
      index += 8;
    } else {
      throw new Error(`unsupported wire type ${wireType}`);
    }
  }
  return fields;
}

export function decodeIngressMessage(buffer) {
  const message = { text: "", client: false };
  for (const { tag, value } of readFields(buffer)) {
    if (tag === 1) message.text = value.toString("utf8");
    else if (tag === 2) message.client = value !== 0n;
    else if (tag === 3) message.media = Buffer.from(value);
  }
  return message;
}

export function encodeIngressMessage({ text = "", client = false, media }) {
  const parts = [];
  if (text) parts.push(lengthDelimited(1, Buffer.from(text, "utf8")));
  if (client) parts.push(field(2, 0, varint(1)));
  if (media?.length) parts.push(lengthDelimited(3, Buffer.from(media)));
  return Buffer.concat(parts);
}

export function decodeDshMessage(buffer) {
  const message = { message: { text: "", client: false }, category: 0, uid: 0n };
  for (const { tag, value } of readFields(buffer)) {
    if (tag === 1) message.message = decodeIngressMessage(value);
    else if (tag === 2) message.category = Number(value);
    else if (tag === 3) message.uid = value;
  }
  return message;
}

export function encodeDshHistory({ history = [], uid = 0n }) {
  const parts = history.map((message) => lengthDelimited(1, encodeIngressMessage(message)));
  if (uid) parts.push(field(2, 0, varint(uid)));
  return Buffer.concat(parts);
}

export function encodeDshMessage({ message, category, uid }) {
  const categoryValue = typeof category === "number" ? category : CATEGORY_VALUE[category];
  if (categoryValue === undefined) throw new Error(`unknown category ${category}`);
  const parts = [lengthDelimited(1, encodeIngressMessage(message)), field(2, 0, varint(categoryValue))];
  if (uid) parts.push(field(3, 0, varint(uid)));
  return Buffer.concat(parts);
}
