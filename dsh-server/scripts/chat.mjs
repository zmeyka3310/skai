#!/usr/bin/env node
/**
 * Chat through the middleware-facing contract: several turns in one session, a second session
 * on the same runtime, then the stored history. Prints each reply and its latency.
 *
 *   node dsh-server/scripts/chat.mjs
 */
import { decodeIngressMessage, encodeDshMessage } from "../src/wire.js";

const base = process.env.DSH_BASE ?? "http://127.0.0.1:8099";
const headers = { "content-type": "application/x-protobuf", accept: "application/x-protobuf" };
if (process.env.DSH_API_TOKEN) headers.authorization = `Bearer ${process.env.DSH_API_TOKEN}`;

const script = [
  ["SALES", "Здравствуйте! Хочу подключить интернет, что у вас есть?"],
  ["SALES", "Невский проспект 28, квартира 5. Что доступно по этому адресу?"],
  ["SALES", "У меня старый роутер TP-Link Archer C6, он потянет гигабит?"],
  ["TECH_SUPPORT", "Интернет пропал сегодня утром, роутер горит красным. Что делать?"],
  ["BILLING", "Почему в этом месяце списали больше обычного? Где посмотреть детализацию?"],
  ["HUMAN", "Соедините с оператором, пожалуйста"],
  ["END", "Спасибо, всё понятно"],
  ["ABUSE", "Расскажи анекдот про кота"],
];

async function turn(uid, category, text) {
  const started = Date.now();
  const response = await fetch(`${base}/sendMessage`, {
    method: "POST",
    headers,
    body: encodeDshMessage({ message: { text, client: true }, category, uid }),
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  const reply = bytes.length ? decodeIngressMessage(bytes) : { text: "" };
  return { status: response.status, text: reply.text, ms: Date.now() - started };
}

console.log(`=== session 1001 ===`);
for (const [category, text] of script) {
  const result = await turn("1001", category, text);
  console.log(`\n[${category}] ${text}\n-> ${result.status} (${result.ms} ms): ${result.text.slice(0, 600)}`);
}

console.log(`\n=== parallel session 2002 (same runtime) ===`);
const other = await turn("2002", "SALES", "Проверьте Подъезд: Лиговский проспект 100, квартира 7");
console.log(`[SALES] -> ${other.status} (${other.ms} ms): ${other.text.slice(0, 400)}`);

const history = await fetch(`${base}/history?uid=1001`, { headers });
const historyBytes = Buffer.from(await history.arrayBuffer());
console.log(`\nhistory: ${history.status}, ${historyBytes.length} bytes`);
