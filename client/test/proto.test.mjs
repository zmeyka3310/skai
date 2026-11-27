import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  decodeIngressHistory,
  decodeIngressMessage,
  encodeIngressHistory,
  encodeIngressMessage,
} from '../src/proto.js';

test('IngressMessage: кодирование и декодирование совпадают', () => {
  const bytes = encodeIngressMessage({ text: 'Нужен тариф для 4K 👋', client: true });
  assert.deepEqual(decodeIngressMessage(bytes), { text: 'Нужен тариф для 4K 👋', client: true });
});

test('IngressMessage: client=false кодируется и читается', () => {
  const bytes = encodeIngressMessage({ text: 'ok', client: false });
  assert.equal(decodeIngressMessage(bytes).client, false);
});

test('IngressMessage: вложение сохраняется побайтово', () => {
  const media = new Uint8Array([0xff, 0xd8, 0xff, 0x00, 0x01]);
  const decoded = decodeIngressMessage(encodeIngressMessage({ text: 'фото', client: true, media }));
  assert.deepEqual(Array.from(decoded.media), Array.from(media));
});

test('IngressMessage: пустое сообщение — это только флаг client', () => {
  const decoded = decodeIngressMessage(encodeIngressMessage({ text: '', client: true }));
  assert.deepEqual(decoded, { text: '', client: true });
});

test('IngressHistory: порядок сохраняется (oldest-first)', () => {
  const bytes = encodeIngressHistory([
    { text: 'первое', client: true },
    { text: 'ответ', client: false },
    { text: 'второе', client: true },
  ]);
  assert.deepEqual(decodeIngressHistory(bytes).map((m) => m.text), ['первое', 'ответ', 'второе']);
  assert.deepEqual(decodeIngressHistory(bytes).map((m) => m.client), [true, false, true]);
});

test('IngressHistory: пустая история — пустой массив', () => {
  assert.deepEqual(decodeIngressHistory(new Uint8Array()), []);
});

test('Неизвестные поля пропускаются, а не ломают разбор', () => {
  const bytes = new Uint8Array([
    0x10, 0x2a, // field 2, varint (uid в DshHistory)
    0x4a, 0x02, 0x68, 0x69, // field 9, length-delimited "hi"
    0x0a, 0x04, 0x0a, 0x02, 0x6f, 0x6b, // field 1 → IngressMessage{text:"ok"}
  ]);
  const history = decodeIngressHistory(bytes);
  assert.deepEqual(history.map((m) => m.text), ['ok']);
});

test('Битые байты — понятная ошибка, а не тихий мусор', () => {
  assert.throws(() => decodeIngressMessage(new Uint8Array([0x0a, 0x05, 0x61])), /Truncated field/);
  assert.throws(() => decodeIngressMessage(new Uint8Array([0x0b])), /Unsupported wire type/);
});
