#!/usr/bin/env node
/**
 * Exercise the middleware-facing contract without the middleware:
 * encode a DshMessage, POST /sendMessage, decode the IngressMessage reply, read /history.
 *
 *   node dsh-server/scripts/selftest.mjs SALES "Невский 28, хочу подключить" [uid]
 */
import { CATEGORY_VALUE, decodeIngressMessage, encodeIngressMessage } from "../src/wire.js";

const [category = "SALES", text = "Здравствуйте", uid = "42"] = process.argv.slice(2);
const base = process.env.DSH_BASE ?? "http://127.0.0.1:8099";

function encodeDshMessage({ message, category, uid }) {
  const fields = [];
  const enc = (tag, value) => {
    const len = Buffer.from(value);
    const varint = (n) => {
      const bytes = [];
      let v = Number(n);
      do {
        let b = v & 0x7f;
        v >>>= 7;
        if (v) b |= 0x80;
        bytes.push(b);
      } while (v);
      return Buffer.from(bytes);
    };
    const key = varint((tag << 3) | 2);
    return Buffer.concat([key, varint(len.length), len]);
  };
  const msg = encodeIngressMessage(message);
  fields.push(enc(1, msg));
  const value = CATEGORY_VALUE[category];
  const key = Buffer.from([(2 << 3) | 0]);
  fields.push(Buffer.concat([key, Buffer.from([value])]));
  // uid (uint64 varint)
  const uidBytes = [];
  let v = BigInt(uid);
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v > 0n) b |= 0x80;
    uidBytes.push(b);
  } while (v > 0n);
  fields.push(Buffer.concat([Buffer.from([(3 << 3) | 0]), Buffer.from(uidBytes)]));
  return Buffer.concat(fields);
}

const headers = { "content-type": "application/x-protobuf", accept: "application/x-protobuf" };
if (process.env.DSH_API_TOKEN) headers.authorization = `Bearer ${process.env.DSH_API_TOKEN}`;

const started = Date.now();
const response = await fetch(`${base}/sendMessage`, {
  method: "POST",
  headers,
  body: encodeDshMessage({ message: { text, client: true }, category, uid }),
});
const bytes = Buffer.from(await response.arrayBuffer());
console.log(`status=${response.status} type=${response.headers.get("content-type")} ${Date.now() - started}ms`);
if (bytes.length) console.log(JSON.stringify(decodeIngressMessage(bytes)));

const history = await fetch(`${base}/history?uid=${uid}`, { headers });
const historyBytes = Buffer.from(await history.arrayBuffer());
console.log(`history status=${history.status} bytes=${historyBytes.length} type=${history.headers.get("content-type")}`);
