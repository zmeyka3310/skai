/**
 * DSH-side service for the SkyNet bot.
 *
 * Speaks the middleware contract from entities.proto:
 *   GET  /history?uid=<decimal>   -> DshHistory        (application/x-protobuf)
 *   POST /sendMessage             -> DshMessage        (application/x-protobuf) -> IngressMessage reply
 *
 * The category is the mode. ABUSE never reaches a model, END closes the dialogue, HUMAN goes to
 * the CRM stub; TECH_SUPPORT / BILLING / SALES pass a pplx-decider-flash-v1.3 routing round and
 * either get a canned reply or the mode's DSH agent with its own system prompt and tools.
 */
import { createServer } from "node:http";
import { appendFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Decider } from "./decider.js";
import { DshRuntime } from "./dsh.js";
import { billing, listTariffs, lookupAddress, routerVerdict } from "./synth.js";
import { CATEGORY, decodeDshMessage, encodeDshHistory, encodeIngressMessage } from "./wire.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const PORT = Number(process.env.PORT ?? 8099);
const DSH_HOME = process.env.SKAI_DSH_HOME ?? join(ROOT, "var", "dsh-home");
const AGENT_CWD = process.env.AGENT_CWD ?? join(ROOT, "var", "agent-workspace");
const VAR = join(ROOT, "var");
const BODY_LIMIT = 25 * 1024 * 1024;

const PROFILES = { SALES: "skai-sales", TECH_SUPPORT: "skai-tech", BILLING: "skai-billing" };
const CLOSING = "Готово. Если понадобится — я здесь.";
const GREETING = "Здравствуйте! Я Скай, помощник SkyNet. Подскажите адрес — улица, дом и квартира, — и я проверю, что можно подключить.";
const ASK_ADDRESS = "Подскажите адрес: улица, дом и квартира. Без адреса не смогу проверить подключение.";

const decider = new Decider();
const runtimes = new Map();
const sessions = new Map(); // uid -> { history: IngressMessage[], closed: boolean }

const byUid = (uid) => {
  const key = String(uid);
  if (!sessions.has(key)) sessions.set(key, { history: [], closed: false });
  return sessions.get(key);
};

async function audit(record) {
  await mkdir(VAR, { recursive: true });
  await appendFile(join(VAR, "audit.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), ...record })}\n`);
}

function runtimeFor(mode) {
  if (!runtimes.has(mode)) {
    runtimes.set(mode, new DshRuntime({ profile: PROFILES[mode], dshHome: DSH_HOME, cwd: AGENT_CWD }));
  }
  return runtimes.get(mode);
}

function cannedFor(mode, intent, text) {
  if (intent === "smalltalk") return GREETING;
  if (mode === "BILLING" && intent === "lk_link") {
    return `Всё это есть в личном кабинете:\n${billing().links.map((link) => `• ${link.title}: ${link.url}`).join("\n")}`;
  }
  if (mode === "SALES" && intent === "address_check" && !/\d/.test(text)) return ASK_ADDRESS;
  return null;
}

/** One turn: pick the reply by category, then by a decider routing round or the mode agent. */
async function answer({ category, text, image, uid }) {
  if (!PROFILES[category]) return { text: "", kind: "noop" };

  let route = null;
  let degraded = false;
  try {
    route = await decider.route(category, text);
  } catch (error) {
    degraded = true;
    process.stderr.write(`decider unavailable: ${error.message}\n`);
  }

  const intent = route?.intent ?? "other";
  const needsAgent = route ? route.needsAgent >= Number(process.env.AGENT_THRESHOLD ?? 0.5) : true;
  const canned = needsAgent ? null : cannedFor(category, intent, text);
  if (canned) {
    await audit({ kind: "canned", uid, category, intent, decision: route, degraded });
    return { text: canned, kind: "canned", intent, decision: route, degraded };
  }

  const runtime = runtimeFor(category);
  const turn = await runtime.ask(`${category.toLowerCase()}:${uid}`, text, image);
  await audit({ kind: "agent", uid, category, intent, decision: route, degraded, finishReason: turn.finishReason });
  return { text: turn.text, kind: "agent", intent, decision: route, degraded };
}

function authorized(request) {
  const token = process.env.DSH_API_TOKEN;
  if (!token) return true;
  return request.headers.authorization === `Bearer ${token}`;
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let length = 0;
    request.on("data", (chunk) => {
      length += chunk.length;
      if (length > BODY_LIMIT) reject(new Error("body too large"));
      else chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

function protobuf(response, status, body) {
  response.writeHead(status, { "content-type": "application/x-protobuf", "content-length": body.length, "x-content-type-options": "nosniff" });
  response.end(body);
}

function json(response, status, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(body) });
  response.end(body);
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
  try {
    if (request.method === "GET" && url.pathname === "/health") {
      return json(response, 200, { status: "ok", decider: await decider.health(), modes: Object.keys(PROFILES) });
    }
    // Tool-facing synthetic data (the mode agents call these).
    if (request.method === "GET" && url.pathname === "/v1/facts/billing") return json(response, 200, billing());
    if (request.method === "GET" && url.pathname.startsWith("/v1/facts/")) {
      const kind = url.pathname.split("/").pop();
      const args = Object.fromEntries(url.searchParams);
      if (kind === "address") return json(response, 200, lookupAddress(args));
      if (kind === "tariffs") return json(response, 200, listTariffs(args));
      if (kind === "router") return json(response, 200, routerVerdict(args));
      return json(response, 404, { error: "unknown_fact" });
    }
    if (request.method === "POST" && (url.pathname === "/v1/leads" || url.pathname === "/v1/incidents")) {
      const payload = JSON.parse((await readBody(request)).toString("utf8") || "{}");
      const id = `${url.pathname.endsWith("leads") ? "lead" : "inc"}${Date.now().toString(36)}`;
      await mkdir(VAR, { recursive: true });
      await appendFile(join(VAR, "applications.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), id, kind: url.pathname, ...payload })}\n`);
      return json(response, 200, { id, status: "created", kind: url.pathname.slice(4) });
    }
    if (!authorized(request)) {
      response.writeHead(401).end();
      return;
    }
    if (request.method === "GET" && url.pathname === "/history") {
      const uid = url.searchParams.get("uid") ?? "0";
      const session = byUid(uid);
      return protobuf(response, 200, encodeDshHistory({ history: session.history, uid: BigInt(uid) }));
    }
    if (request.method === "POST" && url.pathname === "/sendMessage") {
      const body = await readBody(request);
      let dshMessage;
      try {
        dshMessage = decodeDshMessage(body);
      } catch {
        response.writeHead(400).end();
        return;
      }
      const category = CATEGORY[dshMessage.category];
      const uid = dshMessage.uid.toString();
      const text = dshMessage.message.text.trim();
      const session = byUid(uid);

      if (category === "ABUSE") {
        await audit({ kind: "rejected", uid, category, reason: "abuse" });
        response.writeHead(403).end();
        return;
      }
      if (category === "END") {
        session.closed = true;
        session.history.push({ text: CLOSING, client: false });
        await audit({ kind: "end", uid, category });
        return protobuf(response, 200, encodeIngressMessage({ text: CLOSING, client: false }));
      }
      if (category === "HUMAN") {
        await mkdir(VAR, { recursive: true });
        await appendFile(join(VAR, "crm.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), uid, text })}\n`);
        session.history.push({ text, client: true }, { text: "Зову человека.", client: false });
        await audit({ kind: "handoff", uid, category });
        return protobuf(response, 200, encodeIngressMessage({ text: "Зову человека.", client: false }));
      }
      if (!PROFILES[category]) {
        response.writeHead(400).end();
        return;
      }
      if (!text && !dshMessage.message.media?.length) {
        response.writeHead(400).end();
        return;
      }

      session.history.push({ text, client: true, ...(dshMessage.message.media?.length ? { media: dshMessage.message.media } : {}) });
      const result = await answer({ category, text, image: dshMessage.message.media?.toString("base64"), uid });
      const reply = result.text || "Не смог сформулировать ответ. Попробуйте ещё раз или позовите оператора.";
      session.history.push({ text: reply, client: false });
      return protobuf(response, 200, encodeIngressMessage({ text: reply, client: false }));
    }
    response.writeHead(404).end();
  } catch (error) {
    process.stderr.write(`${error.stack ?? error}\n`);
    response.writeHead(500).end();
  }
});

server.listen(PORT, "127.0.0.1", () => {
  process.stderr.write(`skai dsh-server on http://127.0.0.1:${PORT}\n`);
  // Warm one agent runtime per mode so the first real turn does not pay profile + model-list startup.
  for (const mode of Object.keys(PROFILES)) runtimeFor(mode).start().catch((error) => process.stderr.write(`warm ${mode}: ${error.message}\n`));
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    for (const runtime of runtimes.values()) runtime.stop();
    server.close(() => process.exit(0));
  });
}
