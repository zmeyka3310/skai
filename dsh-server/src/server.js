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
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Decider } from "./decider.js";
import { DshRuntime } from "./dsh.js";
import { billing, listTariffs, lookupAddress, routerVerdict } from "./synth.js";
import { CATEGORY, decodeDshMessage, encodeDshHistory, encodeIngressMessage } from "./wire.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const PORT = Number(process.env.PORT ?? 8099);
const HOST = process.env.HOST ?? "127.0.0.1";
const DSH_HOME = process.env.SKAI_DSH_HOME ?? join(ROOT, "var", "dsh-home");
const AGENT_CWD = process.env.AGENT_CWD ?? join(ROOT, "var", "agent-workspace");
const VAR = join(ROOT, "var");
const BODY_LIMIT = 25 * 1024 * 1024;
const BOOT = Date.now().toString(36);

const AGENT_CATEGORIES = new Set(["SALES", "TECH_SUPPORT", "BILLING"]);
const CLOSING = "Готово. Если понадобится — я здесь.";
const GREETING = "Здравствуйте! Я Скай, помощник SkyNet. Подскажите адрес — улица, дом и квартира, — и я проверю, что можно подключить.";
const ASK_ADDRESS = "Подскажите адрес: улица, дом и квартира. Без адреса не смогу проверить подключение.";

const decider = new Decider();
const runtime = new DshRuntime({ dshHome: DSH_HOME, cwd: AGENT_CWD });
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
  if (!AGENT_CATEGORIES.has(category)) return { text: "", kind: "noop" };

  let route = null;
  let degraded = false;
  const routeStarted = Date.now();
  try {
    route = await decider.route(category, text);
  } catch (error) {
    degraded = true;
    process.stderr.write(`decider unavailable: ${error.message}\n`);
  }

  const routeMs = Date.now() - routeStarted;
  const intent = route?.intent ?? "other";
  // Changing a tariff is tariff selection, not billing: same message, SALES mode for this turn.
  const mode = category === "BILLING" && intent === "tariff_change" ? "SALES" : category;
  const needsAgent = route ? route.needsAgent >= Number(process.env.AGENT_THRESHOLD ?? 0.5) : true;
  const canned = needsAgent ? null : cannedFor(category, intent, text);
  if (canned) {
    await audit({ kind: "canned", uid, category, intent, decision: route, degraded, deciderMs: routeMs });
    return {
      text: canned,
      kind: "canned",
      mode,
      intent,
      decision: route,
      degraded,
      deciderMs: routeMs,
      needsAgent: route?.needsAgent ?? null,
      probabilities: route?.probabilities ?? null,
    };
  }

  const agentStarted = Date.now();
  const turn = await runtime.ask(`${BOOT}:${uid}`, text, mode, image);
  await audit({
    kind: "agent",
    uid,
    category,
    intent,
    decision: route,
    degraded,
    finishReason: turn.finishReason,
    deciderMs: routeMs,
    agentMs: Date.now() - agentStarted,
  });
  return {
    text: turn.text,
    kind: "agent",
    intent,
    mode,
    decision: route,
    degraded,
    deciderMs: routeMs,
    agentMs: Date.now() - agentStarted,
    needsAgent: route?.needsAgent ?? null,
    probabilities: route?.probabilities ?? null,
  };
}

/** Category routing shared by the middleware path and the live console. */
async function handleMessage({ uid, category, text, image, media }) {
  if (category === "ABUSE") {
    await audit({ kind: "rejected", uid, category, reason: "abuse" });
    return { status: 403, body: { kind: "rejected", error: "abuse_not_accepted", category } };
  }
  if (category === "END") {
    const session = byUid(uid);
    session.closed = true;
    session.history.push({ text: CLOSING, client: false });
    await audit({ kind: "end", uid, category });
    return { status: 200, body: { kind: "end", text: CLOSING, category } };
  }
  if (category === "HUMAN") {
    await mkdir(VAR, { recursive: true });
    await appendFile(join(VAR, "crm.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), uid, text })}\n`);
    byUid(uid).history.push({ text, client: true }, { text: "Зову человека.", client: false });
    await audit({ kind: "handoff", uid, category });
    return { status: 200, body: { kind: "handoff", text: "Зову человека.", category } };
  }
  if (!AGENT_CATEGORIES.has(category)) {
    return { status: 400, body: { kind: "error", error: "unknown_category", category } };
  }
  if (!text && !image) return { status: 400, body: { kind: "error", error: "empty_message", category } };
  const session = byUid(uid);
  session.history.push({ text, client: true, ...(media?.length ? { media } : {}) });
  const result = await answer({ category, text, image, uid });
  const reply = result.text || "Не смог сформулировать ответ. Попробуйте ещё раз или позовите оператора.";
  session.history.push({ text: reply, client: false });
  return { status: 200, body: { category, ...result, text: reply } };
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
    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/live")) {
      const page = await readFile(join(HERE, "live.html"));
      response.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-length": page.length });
      return response.end(page);
    }
    if (request.method === "POST" && url.pathname === "/v1/live/message") {
      const payload = JSON.parse((await readBody(request)).toString("utf8") || "{}");
      let category = payload.category ?? "AUTO";
      let classifier = null;
      if (category === "AUTO") {
        const startedAt = Date.now();
        try {
          classifier = await decider.classify(payload.text ?? "");
          category = classifier.category;
          classifier.ms = Date.now() - startedAt;
        } catch (error) {
          return json(response, 502, { kind: "error", error: "classifier_failed", message: error.message });
        }
      }
      const result = await handleMessage({
        uid: payload.uid ?? "live",
        category,
        text: payload.text,
        image: payload.image,
      });
      return json(response, result.status, { ...result.body, category, classifier });
    }
    if (request.method === "GET" && url.pathname === "/health") {
      return json(response, 200, { status: "ok", decider: await decider.health(), modes: [...AGENT_CATEGORIES] });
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
      const result = await handleMessage({
        uid: dshMessage.uid.toString(),
        category: CATEGORY[dshMessage.category],
        text: dshMessage.message.text.trim(),
        image: dshMessage.message.media?.toString("base64"),
        media: dshMessage.message.media,
      });
      if (result.status !== 200) {
        response.writeHead(result.status).end();
        return;
      }
      return protobuf(response, 200, encodeIngressMessage({ text: result.body.text, client: false }));
    }
    response.writeHead(404).end();
  } catch (error) {
    process.stderr.write(`${error.stack ?? error}\n`);
    response.writeHead(500).end();
  }
});

server.listen(PORT, HOST, () => {
  process.stderr.write(`skai dsh-server on http://${HOST}:${PORT}\n`);
  // One runtime for every mode; warm it so the first turn does not pay profile + model-list startup.
  runtime.start().catch((error) => process.stderr.write(`warm: ${error.message}\n`));
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    runtime.stop();
    server.close(() => process.exit(0));
  });
}
