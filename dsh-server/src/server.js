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
import { randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Decider } from "./decider.js";
import { DshRuntime } from "./dsh.js";
import {
  billing,
  buildingKey,
  clearOutage,
  changeIncident,
  deskOutages,
  listOutages,
  listTariffs,
  loadOutages,
  coverageQuality,
  districtStats,
  loadCoverage,
  listServices,
  loadServices,
  lookupAddress,
  serviceStatus,
  routerVerdict,
  setOutage,
} from "./synth.js";
import { incidentReports, listenIncidentDesk, lockOutageWriter } from './incident-desk.js';
import { requestRegister } from "./requests.js";
import {
  listPotentials,
  listSignals,
  loadSignals,
  looksLikeProblem,
  notifySkynet,
  recordSignal,
  saveSignals,
  analyticsSignals,
  signalSettings,
} from "./signals.js";
import { loadRouters } from "./routers.js";
import { getConfig, loadConfig, pickVariant, saveConfig, scoreOf, updateConfig } from "./config.js";
import { analyticsWriter } from "./analytics.js";
import { conversationWriter } from "./conversations.js";
import { matchesReportAddress, updateReportAddress } from "./report-address.js";
import { CATEGORY, decodeDshMessage, decodeIngressMessage, encodeDshHistory, encodeIngressMessage } from "./wire.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const PORT = Number(process.env.PORT ?? 8099);
const HOST = process.env.HOST ?? "127.0.0.1";
const DSH_HOME = process.env.SKAI_DSH_HOME ?? join(ROOT, "var", "dsh-home");
const AGENT_CWD = process.env.AGENT_CWD ?? join(ROOT, "var", "agent-workspace");
const VAR = process.env.SKAI_VAR_DIR ?? join(ROOT, "var");
const requests = requestRegister(process.env.SKAI_CRM_DIR ?? join(VAR, "crm"));
const OUTAGES_FILE = join(process.env.SKAI_OUTAGES_DIR ?? VAR, "outages.json");
const SIGNALS_FILE = join(process.env.SKAI_OUTAGES_DIR ?? VAR, "signals.json");
const SKYNET_OUTBOX = join(process.env.SKAI_OUTAGES_DIR ?? VAR, "skynet-outbox.jsonl");
const CONFIG_FILE = join(process.env.SKAI_OUTAGES_DIR ?? VAR, "config.json");
const INTERACTIONS_FILE = join(process.env.SKAI_OUTAGES_DIR ?? VAR, "interactions.jsonl");
const stagedSignals = process.env.SKAI_ADMIN_DEMO_SIGNAL === "1";
let lastConversationError = 0;
const onConversationError = () => {
  if (Date.now() - lastConversationError > 60_000) {
    lastConversationError = Date.now();
    process.stderr.write("conversation archive write failed\n");
  }
};
const archiveDir = process.env.SKAI_CONVERSATIONS_DIR;
const demoArchiveDir = process.env.SKAI_DEMO_CHAT_ARCHIVE === "1" ? process.env.SKAI_DEMO_CONVERSATIONS_DIR : null;
if (demoArchiveDir) await mkdir(demoArchiveDir, { recursive: true, mode: 0o700 }).catch(onConversationError);
const writeStaffArchive = conversationWriter(process.env.SKAI_ARCHIVE_CONVERSATIONS === "1" && process.env.DSH_API_TOKEN?.trim() ? archiveDir : null, onConversationError);
const writeDemoArchive = conversationWriter(demoArchiveDir, onConversationError);
let lastAnalyticsError = 0;
const analytics = analyticsWriter(process.env.SKAI_ANALYTICS_DIR, {
  demo: stagedSignals,
  onError() {
    if (Date.now() - lastAnalyticsError > 60_000) {
      lastAnalyticsError = Date.now();
      process.stderr.write("analytics volume write failed\n");
    }
  },
});
const BOOT_PREFIX = ":"; // session ids are `${BOOT}:${uid}` or `${BOOT}:voice:${uid}`
const BODY_LIMIT = 25 * 1024 * 1024;
const BOOT = Date.now().toString(36);

const AGENT_CATEGORIES = new Set(["SALES", "TECH_SUPPORT", "BILLING"]);
const VOICE_HUMAN_RE = /(человек|оператор|живой|(?:позов|соедин).*(?:поддержк|сотрудник)|поговорить со специалистом)/iu;
const VOICE_END_RE = /(до свидания|всего доброго|пока|закончим|всё, спасибо)/iu;
const GREETING_RE = /^\s*(привет\p{L}*|здравствуй(те)?|добр\p{L}+ (утр\p{L}*|день|дня|вечер\p{L}*)|хай|hello|hi)(?!\p{L})/iu;

/** Greeting on its own: "привет", "доброго утречка!", not a greeting plus a request. */
const isBareGreeting = (text) =>
  GREETING_RE.test(text) && text.replace(/[^\p{L}\s]/gu, "").trim().split(/\s+/).filter(Boolean).length <= 3;
const DEFAULT_SCORING_QUESTION = "Оцени качество этого диалога поддержки провайдера";
const CLOSING = "Готово. Если понадобится — я здесь.";
const VOICE_GREETING =
  "Привет! Я ИИ-ассистент Скай, помогу решить твою проблему, а если не получится — позову человека. Расскажи, пожалуйста, подробнее: что именно не работает и как давно?";
const VOICE_HANDOFF_ASK =
  "Опиши, пожалуйста, свою проблему максимально подробно, чтобы я мог позвать человека из правильного отдела.";
// For now a handoff ends the call: the demo just hangs up instead of transferring.
const VOICE_HANDOFF_DONE = "Спасибо, передаю человеку. До свидания.";
const VOICE_CLOSING = "Хорошо. Если что — звони, я помогу.";
const VOICE_ABUSE = "Я помогаю только с интернетом и подключением. Давай вернёмся к твоей проблеме.";
const GREETING =
  "Здравствуйте! Я Скай, помощник SkyNet. Подскажите адрес — улица, дом и квартира: это поможет проверить ситуацию с подключением.";
const ASK_ADDRESS = "Подскажите адрес — улица, дом и квартира: это поможет проверить ситуацию с подключением.";

const decider = new Decider();
const runtime = new DshRuntime({ dshHome: DSH_HOME, cwd: AGENT_CWD });
const sessions = new Map(); // uid -> { history: IngressMessage[], closed: boolean }
const startedAgentSessions = new Set();
const analyticsTurn = new AsyncLocalStorage();
const activeTools = new Map();
const pendingTurns = new Map();
const dialogueGap = 30 * 60 * 1000;

async function serialTurn(key, run) {
  const task = (pendingTurns.get(key) ?? Promise.resolve()).catch(() => {}).then(run);
  pendingTurns.set(key, task);
  try { return await task; }
  finally { if (pendingTurns.get(key) === task) pendingTurns.delete(key); }
}

async function trackDialogue(session, channel, text, category, run, tools, reportingChannel = channel, turnHeaders = {}, hasMedia = false) {
  const now = Date.now();
  const pending = session.pendingRequest;
  delete session.pendingRequest;
  if (!session.dialogue || now - session.dialogue.last >= dialogueGap) {
    session.dialogue = { id: randomUUID(), outcome: "unknown", pendingReport: false, reported: false, last: now };
  }
  const dialogue = session.dialogue;
  dialogue.last = now;
  if (!dialogue.reported && (channel === "voice" || category === "TECH_SUPPORT") && looksLikeProblem(text)) dialogue.pendingReport = true;
  if (dialogue.pendingReport) dialogue.reportAddress = updateReportAddress(dialogue.reportAddress, text);
  const context = { dialogue, channel, reportingChannel, tools };
  return analyticsTurn.run(context, async () => {
    try {
      const consecutive = pending?.sourceTurn === turnHeaders['x-skai-previous-turn'];
      const confirmed = pending && consecutive && !hasMedia && category !== 'ABUSE' && category !== 'HUMAN' && /^(?:да(?:[, ]+подтверждаю)?|подтверждаю)[.!\s]*$/iu.test(text.trim());
      const turn = confirmed ? await confirmRequest(session, pending, now, text) : await run();
      if (context.proposal && turn.status === 200) {
        const { summary, ...proposal } = context.proposal;
        session.pendingRequest = { ...proposal, sourceTurn: turnHeaders['x-skai-turn'], expires: Date.now() + 5 * 60_000 };
        turn.body.text = summary;
        const last = session.history.at(-1);
        if (last && !last.client) last.text = summary;
      }
      if (turn.status !== 200) return turn;
      const kind = turn.body.kind;
      if (kind === 'request_confirmed') dialogue.outcome = 'success';
      else if (kind === "handoff") dialogue.outcome = "handoff";
      else if (dialogue.outcome !== "success" && dialogue.outcome !== "handoff" && (kind === "agent" || (kind === "canned" && turn.body.intent !== "smalltalk"))) {
        dialogue.outcome = turn.body.failed ? "failure" : "unknown";
      }
      await analytics.dialogue(dialogue.id, reportingChannel, dialogue.outcome);
      if ((kind === "end" || (channel === "voice" && kind === "handoff")) && session.dialogue === dialogue) session.dialogue = null;
      return turn;
    } catch (error) {
      if (dialogue.outcome !== "success" && dialogue.outcome !== "handoff") dialogue.outcome = "failure";
      await analytics.dialogue(dialogue.id, reportingChannel, dialogue.outcome);
      throw error;
    }
  });
}

async function confirmRequest(session, pending, now, answer) {
  const { action, payload, owner } = pending;
  const result = now < pending.expires ? requests.write(action, payload, owner) : { error: 'expired' };
  let text;
  if (result.error) text = result.error === 'expired' ? 'Время подтверждения истекло. Давайте сверим детали ещё раз.' : 'Запись не сохранена. Давайте проверим доступные окна и детали ещё раз.';
  else {
    const { receipt } = result;
    if (result.created && action === 'lead') await analytics.application('/v1/leads', { tariff_id: payload.tariff_id, address_ref: result.building });
    if (result.created && action === 'book') await analytics.visit({ window: receipt.window, address_ref: result.building });
    text = action === 'lead' ? `Демозаявка на подключение создана. Номер: ${receipt.id}.` : `Демовизит ${action === 'edit' ? 'изменён' : 'записан'}: ${receipt.window.date}, ${receipt.window.from}–${receipt.window.to} (МСК). Номер: ${receipt.visit_id}.`;
  }
  session.history.push({ text: answer, client: true }, { text, client: false });
  // This turn bypassed the model. Supply the authoritative receipt on its next turn,
  // so "перенеси мой визит" can refer to the actual ID even in the same SDK session.
  session.requestReceipt = text;
  return { status: 200, body: { kind: result.error ? 'request_failed' : 'request_confirmed', text } };
}

/** Session id carries the mode (`<boot>:<MODE>:<key>`); the mode itself never enters the message. */
async function askAgent({ key, mode, text, image, history }) {
  const variant = pickVariant(key);
  const sessionId = `${BOOT}:${mode}:${variant ?? "-"}:${key}`;
  let prompt = text;
  if (!startedAgentSessions.has(sessionId) && history.length > 1) {
    // The whole prior dialogue, not a summary: the agent must not lose the address or the topic.
    const recap = history
      .slice(0, -1)
      .map((message) => `${message.client ? "Клиент" : "Ассистент"}: ${message.text}`)
      .join("\n")
      .slice(-24000);
    if (recap) prompt = `Контекст предыдущего разговора целиком (не пересказывай его пользователю, используй факты из него):\n${recap}\n\n${text}`;
  }
  startedAgentSessions.add(sessionId);
  const session = byUid(key);
  if (session.requestReceipt) prompt = `Результат подтверждения в предыдущем ходе: ${session.requestReceipt}\n\n${prompt}`;
  const context = analyticsTurn.getStore();
  const active = activeTools.get(sessionId) ?? new Set();
  if (context) context.owner = String(key);
  const call = { context };
  active.add(call);
  activeTools.set(sessionId, active);
  try {
    const result = await runtime.ask(sessionId, prompt, image, (name) => {
      if (context?.tools && context.tools.length < 24 && skaiTools.has(name)) context.tools.push(name);
    });
    delete session.requestReceipt;
    return result;
  }
  finally {
    active.delete(call);
    if (!active.size) activeTools.delete(sessionId);
  }
}
const toolContext = (request, key) => {
  if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(request.socket.remoteAddress)) return null;
  const active = activeTools.get(key);
  return active?.size === 1 ? active.values().next().value.context : null;
};
const skaiTools = new Set(["skai_lookup_address", "skai_list_tariffs", "skai_router", "skai_create_lead",
  "skai_create_incident", "skai_visit_windows", "skai_book_visit", "skai_edit_visit", "skai_billing_links"]);
const failedReply = (turn) => Boolean(turn.error || !turn.text?.trim() || ["error", "timeout", "cancelled", "aborted", "length", "max_tokens"].includes(turn.finishReason));
const lastTurns = new Map(); // uid -> what the last turn decided (for the live console)
let lastInbound = null; // the last turn that arrived through the middleware path
const middlewareCookies = new Map(); // random console session -> middleware cookie
const MIDDLEWARE_BASE = (process.env.MIDDLEWARE_BASE ?? "http://127.0.0.1:3000").replace(/\/$/, "");

const byUid = (uid) => {
  const key = String(uid);
  if (!sessions.has(key)) sessions.set(key, { history: [], closed: false });
  return sessions.get(key);
};

async function audit(record, outcome = null) {
  await mkdir(VAR, { recursive: true });
  await appendFile(join(VAR, "audit.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), ...record })}\n`);
  await analytics.turn({ ...record, outcome, channel: analyticsTurn.getStore()?.reportingChannel });
}

function cannedFor(mode, intent, text) {
  if (intent === "smalltalk") return isBareGreeting(text) ? GREETING : null;
  if (mode === "BILLING" && intent === "lk_link") {
    return `Всё это есть в личном кабинете:\n${billing().links.map((link) => `• ${link.title}: ${link.url}`).join("\n")}`;
  }
  if (mode === "SALES" && intent === "address_check" && !/\d/.test(text)) return ASK_ADDRESS;
  return null;
}

/** One turn: pick the reply by category, then by a decider routing round or the mode agent. */
const SERVICE_INSIST = /(вы виноват|провайдер|исправ|сделайте|обязан|жалоб|это из-за васдолжны)/iu;

/** A named external service with a known problem is answered without troubleshooting. */
function externalServiceReply(text, session) {
  let service = serviceStatus(text);
  if (!service && session?.lastService && SERVICE_INSIST.test(text)) {
    service = listServices().find((item) => item.id === session.lastService) ?? null;
  }
  if (!service || service.status === "ok") return null;
  const insists = session?.lastService === service.id || SERVICE_INSIST.test(text);
  session.lastService = service.id;
  if (insists) {
    return { handoff: true, text: `Тут я не помогу: ${service.name} — ${service.scope}. Это не на стороне провайдера, поэтому передаю человеку — он объяснит подробнее.` };
  }
  if (service.status === "blocked") {
    return { text: `${service.name} — ${service.scope}. Мы тут ни при чём: наш интернет работает нормально, остальные сайты открываются.` };
  }
  return { text: `${service.name} — ${service.scope}. Это не только у вас и не на стороне провайдера: наша линия в порядке — остальные сайты открываются. Траблшутинг не нужен, дождитесь восстановления сервиса.` };
}

async function answer({ category, text, image, uid, state, channel = "chat" }) {
  if (!AGENT_CATEGORIES.has(category) && category !== "VOICE") return { text: "", kind: "noop" };

  const session = byUid(channel === "voice" ? `voice:${uid}` : uid);
  const external = externalServiceReply(text, session);
  if (external) {
    if (external.handoff) {
      await mkdir(VAR, { recursive: true });
      await appendFile(join(VAR, "crm.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), uid, channel, text })}\n`);
      return { text: external.text, kind: "handoff", mode: channel === "voice" ? "VOICE" : category, external_service: true };
    }
    return { text: external.text, kind: "canned", mode: channel === "voice" ? "VOICE" : category, external_service: true };
  }

  if (channel === "voice") {
    // A call is one voice mode: no routing round, no canned replies, the agent answers.
    const startedAt = Date.now();
    let turn;
    try {
      turn = await askAgent({ key: uid, mode: "VOICE", text, image, history: byUid(uid).history });
    } catch (error) {
      if (!error.timeout) throw error;
      turn = { text: "", finishReason: "timeout", error: error.message };
    }
    await audit({ kind: "voice_agent", uid, finishReason: turn.finishReason, agentMs: Date.now() - startedAt }, turn.error ? "error" : !turn.text?.trim() ? "empty" : null);
    return { text: turn.text, kind: "agent", failed: failedReply(turn), mode: "VOICE", intent: null, deciderMs: 0, agentMs: Date.now() - startedAt };
  }

  let route = null;
  let degraded = false;
  const routeStarted = Date.now();
  try {
    route = await decider.route(category, state ?? text);
  } catch {
    degraded = true;
    process.stderr.write("decider unavailable\n");
  }

  const routeMs = Date.now() - routeStarted;
  const intent = route?.intent ?? "other";
  // Changing a tariff is tariff selection, not billing: same message, SALES mode for this turn.
  const mode = channel === "voice" ? "VOICE" : category === "BILLING" && intent === "tariff_change" ? "SALES" : category;
  const needsAgent = route ? route.needsAgent >= Number(process.env.AGENT_THRESHOLD ?? 0.5) : true;
  const canned = needsAgent || image ? null : cannedFor(category, intent, text);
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
  let turn;
  try {
    turn = await askAgent({ key: uid, mode, text, image, history: byUid(uid).history });
  } catch (error) {
    // A timed-out turn is a product outcome: answer with the fallback text and mark it failed.
    // A dead runtime is not — that stays an HTTP failure so the caller can retry/route.
    if (!error.timeout) throw error;
    turn = { text: "", finishReason: "timeout", error: error.message };
  }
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
  }, turn.error ? "error" : !turn.text?.trim() ? "empty" : null);
  return {
    text: turn.text,
    kind: "agent",
    failed: failedReply(turn),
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
  if (image && (category === "HUMAN" || category === "END")) {
    return { status: 409, body: { kind: "error", error: "photo_not_supported_for_category", category } };
  }
  if (category === "ABUSE") {
    await audit({ kind: "rejected", uid, category, reason: "abuse" });
    return { status: 403, body: { kind: "rejected", error: "abuse_not_accepted", category } };
  }
  if (category === "END") {
    const session = byUid(uid);
    await finishInteraction({ uid, channel: "chat", key: uid });
    // "END" means the user is done with an existing dialogue. Without an assistant turn there is
    // nothing to end, and a greeting/question is never an ending: answer as a greeting instead.
    const hasDialogue = session.history.some((message) => message.client === false);
    if (!hasDialogue) {
      session.history.push({ text, client: true }, { text: GREETING, client: false });
      lastTurns.set(String(uid), { category, kind: "canned", intent: "smalltalk", mode: category, reason: "end_guard" });
      await audit({ kind: "end_guard", uid, category, reason: "no_dialogue" });
      return { status: 200, body: { kind: "canned", text: GREETING, category, intent: "smalltalk", mode: category } };
    }
    session.closed = true;
    session.history.push({ text: CLOSING, client: false });
    await audit({ kind: "end", uid, category });
    return { status: 200, body: { kind: "end", text: CLOSING, category } };
  }
  if (category === "HUMAN") {
    await finishInteraction({ uid, channel: "chat", key: uid });
    await mkdir(VAR, { recursive: true });
    await appendFile(join(VAR, "crm.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), uid, text })}\n`);
    await analytics.crm(analyticsTurn.getStore()?.reportingChannel ?? "chat");
    byUid(uid).history.push({ text, client: true }, { text: "Зову человека.", client: false });
    await audit({ kind: "handoff", uid, category });
    return { status: 200, body: { kind: "handoff", text: "Зову человека.", category } };
  }
  if (!AGENT_CATEGORIES.has(category)) {
    return { status: 400, body: { kind: "error", error: "unknown_category", category } };
  }
  if (!text && !image) return { status: 400, body: { kind: "error", error: "empty_message", category } };
  const session = byUid(uid);
  if (!image && !session.history.some((message) => message.client === false) && isBareGreeting(text)) {
    session.history.push({ text, client: true }, { text: GREETING, client: false });
    lastTurns.set(String(uid), { category, kind: "canned", intent: "smalltalk", mode: category, reason: "greeting" });
    await audit({ kind: "canned", uid, category, intent: "smalltalk", reason: "greeting" });
    return { status: 200, body: { category, kind: "canned", intent: "smalltalk", mode: category, text: GREETING } };
  }
  session.history.push({ text, client: true, ...(media?.length ? { media } : {}) });
  // The decider classifies the last message, but it needs the thread: short answers like
  // «невский проспект» or «а сколько стоит?» only mean something with the previous turns.
  const state = session.history.slice(-10).map((message) => `${message.client ? "Client" : "Dsh"}: ${message.text}`);
  const result = await answer({ category, text, image, uid, state });
  const reply = result.text || "Не смог сформулировать ответ. Попробуйте ещё раз или позовите оператора.";
  session.history.push({ text: reply, client: false });
  lastTurns.set(String(uid), {
    category,
    kind: result.kind,
    intent: result.intent,
    mode: result.mode,
    deciderMs: result.deciderMs,
    agentMs: result.agentMs,
    needsAgent: result.needsAgent,
    probabilities: result.probabilities,
  });
  return { status: 200, body: { category, ...result, text: reply } };
}

/** Voice channel: no topic categories, one voice mode, own history; handoff asks for details. */
async function handleVoice({ uid, text }) {
  const key = `voice:${uid}`;
  const session = byUid(key);
  if (session.closed) {
    // The previous call ended with a handoff; the next utterance starts a new call.
    session.closed = false;
    session.history = [];
  }
  if (session.history.length === 0 && !text) {
    session.history.push({ text: VOICE_GREETING, client: false });
    await analytics.turn({ kind: "voice_greeting" });
    return { status: 200, body: { kind: "greeting", text: VOICE_GREETING, channel: "voice" } };
  }
  if (!text) return { status: 400, body: { kind: "error", error: "empty_message", channel: "voice" } };
  session.history.push({ text, client: true });

  const askedForDetails = session.history.some((message) => message.text === VOICE_HANDOFF_ASK);
  if (askedForDetails || VOICE_HUMAN_RE.test(text)) {
    if (!askedForDetails) {
      // First ask for a detailed description so the right department gets the ticket.
      session.history.push({ text: VOICE_HANDOFF_ASK, client: false });
      await audit({ kind: "voice_handoff_ask", uid });
      return { status: 200, body: { kind: "handoff_ask", text: VOICE_HANDOFF_ASK, channel: "voice" } };
    }
    // The description arrived: hand the call to a human with it.
    await mkdir(VAR, { recursive: true });
    await appendFile(join(VAR, "crm.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), uid, channel: "voice", text })}\n`);
    await analytics.crm("voice");
    await finishInteraction({ uid, channel: "voice", mode: "VOICE", key });
    session.history.push({ text: VOICE_HANDOFF_DONE, client: false });
    session.closed = true;
    await audit({ kind: "voice_handoff", uid });
    return { status: 200, body: { kind: "handoff", text: VOICE_HANDOFF_DONE, hangup: true, channel: "voice" } };
  }
  if (VOICE_END_RE.test(text)) {
    await finishInteraction({ uid, channel: "voice", mode: "VOICE", key });
    session.history.push({ text: VOICE_CLOSING, client: false });
    await analytics.turn({ kind: "voice_end" });
    return { status: 200, body: { kind: "end", text: VOICE_CLOSING, channel: "voice" } };
  }

  const state = session.history.slice(-10).map((message) => `${message.client ? "Client" : "Dsh"}: ${message.text}`);
  const result = await answer({ category: "VOICE", text, uid: key, state, channel: "voice" });
  session.history.push({ text: result.text, client: false });
  return { status: 200, body: { ...result, channel: "voice" } };
}

/** Classify the finished interaction and keep its desirability for A/B. */
async function finishInteraction({ uid, channel, mode, key }) {
  const session = byUid(key);
  if (session.history.length < 2 || session.scored) return null;
  const transcript = session.history
    .map((message) => `${message.client ? "Клиент" : "Ассистент"}: ${message.text}`)
    .join("\n")
    .slice(-12000);
  const config = getConfig();
  const variant = pickVariant(key);
  let decision;
  try {
    decision = await decider.decide({
      state: transcript,
      questions: {
        quality: {
          type: "choice",
          instructions: config.scoring?.question ?? DEFAULT_SCORING_QUESTION,
          criteria: config.scoring?.criteria ?? {},
        },
      },
    });
  } catch {
    process.stderr.write("interaction scoring unavailable\n");
    return null;
  }
  const answer = decision.answers?.quality ?? {};
  const probabilities = answer.probabilities ?? {};
  const entry = {
    at: new Date().toISOString(),
    uid: String(uid),
    channel: channel ?? "chat",
    mode: mode ?? null,
    variant,
    verdict: answer.choice ?? null,
    confidence: answer.confidence ?? null,
    probabilities,
    score: Math.round(scoreOf(probabilities) * 1000) / 1000,
    turns: session.history.length,
  };
  session.scored = true;
  await mkdir(VAR, { recursive: true });
  await appendFile(INTERACTIONS_FILE, `${JSON.stringify(entry)}\n`);
  await audit({ kind: "interaction", uid: entry.uid, channel: entry.channel, variant, verdict: entry.verdict, score: entry.score });
  return entry;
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

await mkdir(dirname(OUTAGES_FILE), { recursive: true });
const writerLock = lockOutageWriter(join(dirname(OUTAGES_FILE), 'outage-writer.sqlite'));
const reports = incidentReports(join(dirname(OUTAGES_FILE), 'incident-reports.sqlite'));
await loadSignals(SIGNALS_FILE);
const routerPath = ["toh.json", "toh.json.gz", "routers.csv"]
  .map((name) => join(ROOT, "data", name))
  .find((path) => existsSync(path));
const routerRows = routerPath ? await loadRouters(routerPath) : 0;
const coveragePath = process.env.SKAI_COVERAGE_FILE ?? ["coverage.json", "coverage.json.gz"]
  .map((name) => join(ROOT, "data", name))
  .find((path) => existsSync(path));
const coverageRows = coveragePath ? await loadCoverage(coveragePath) : 0;
await loadServices(join(ROOT, "data", "services.json"));
await loadOutages(OUTAGES_FILE);
await loadConfig(CONFIG_FILE);
await saveSignals(SIGNALS_FILE);
await analytics.start();
await analytics.outages(listOutages());
await analytics.signals(analyticsSignals(), signalSettings.threshold, signalSettings.windowHours);
let signalSnapshot = JSON.stringify(analyticsSignals());
const publishSignals = async () => {
  const rows = analyticsSignals();
  const snapshot = JSON.stringify(rows);
  if (snapshot === signalSnapshot) { await saveSignals(SIGNALS_FILE); return; }
  signalSnapshot = snapshot;
  await saveSignals(SIGNALS_FILE);
  await analytics.signals(rows, signalSettings.threshold, signalSettings.windowHours);
};
const signalRefresh = setInterval(() => { void publishSignals().catch(() => { signalSnapshot = null; }); }, 30_000);
signalRefresh.unref();

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
  try {
    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/live")) {
      const page = await readFile(join(HERE, "live.html"));
      response.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-length": page.length });
      return response.end(page);
    }
    // End-to-end path for the console: the browser -> this proxy -> the real middleware,
    // which runs its own classifier and forwards the protobuf DshMessage back here.
    if (request.method === "POST" && url.pathname === "/v1/live/middleware") {
      const payload = JSON.parse((await readBody(request)).toString("utf8") || "{}");
      const text = String(payload.text ?? "");
      try {
        const consoleSession = /(?:^|;\s*)skai_console=([\da-f-]{36})(?:;|$)/.exec(request.headers.cookie ?? '')?.[1];
        let cookie = middlewareCookies.get(consoleSession);
        if (!cookie) {
          const whoami = await fetch(`${MIDDLEWARE_BASE}/whoami`, { redirect: "error" });
          cookie = (whoami.headers.getSetCookie?.() ?? []).map((value) => value.split(";")[0]).join("; ");
          if (!cookie) return json(response, 502, { kind: "error", error: "middleware_no_cookie" });
          const sessionId = randomUUID();
          middlewareCookies.set(sessionId, cookie);
          response.setHeader('set-cookie', `skai_console=${sessionId}; HttpOnly; SameSite=Strict; Path=/v1/live/middleware`);
        }
        const startedAt = Date.now();
        const media = typeof payload.image === "string" && payload.image
          ? Buffer.from(payload.image.replace(/^data:[^;]+;base64,/u, ""), "base64")
          : undefined;
        const sent = await fetch(`${MIDDLEWARE_BASE}/sendMessage`, {
          method: "POST",
          headers: { "content-type": "application/x-protobuf", accept: "application/x-protobuf", cookie },
          body: encodeIngressMessage({ text, client: true, media }),
          redirect: "error",
        });
        const bytes = Buffer.from(await sent.arrayBuffer());
        if (sent.status === 422) {
          return json(response, 200, { kind: "rejected", text: "Отклонено классификатором middleware (ABUSE).", source: "middleware" });
        }
        if (!sent.ok) {
          return json(response, 200, { kind: "error", text: `middleware ${sent.status}`, source: "middleware" });
        }
        const reply = decodeIngressMessage(bytes);
        const last = lastInbound && Date.now() - lastInbound.at < 20_000 ? lastInbound : {};
        return json(response, 200, {
          ...last,
          kind: last.kind ?? "agent",
          text: reply.text,
          source: "middleware",
          totalMs: Date.now() - startedAt,
        });
      } catch (error) {
        return json(response, 200, { kind: "error", text: `middleware: ${error.message}`, source: "middleware" });
      }
    }
    if (request.method === "POST" && url.pathname === "/v1/voice/start") {
      // Played as soon as the call is answered: seed the greeting into the call history.
      const payload = JSON.parse((await readBody(request)).toString("utf8") || "{}");
      const key = `voice:${String(payload.uid ?? "voice")}`;
      const session = byUid(key);
      if (!session.history.length) session.history.push({ text: VOICE_GREETING, client: false });
      return json(response, 200, { kind: "greeting", text: VOICE_GREETING, channel: "voice" });
    }
    if (request.method === "POST" && url.pathname === "/v1/voice/message") {
      const payload = JSON.parse((await readBody(request)).toString("utf8") || "{}");
      const uid = `debug:${String(payload.uid ?? "voice")}`;
      const text = String(payload.text ?? "").trim();
      const result = await handleVoice({ uid, text });
      return json(response, result.status, result.body);
    }
    if (request.method === "POST" && url.pathname === "/v1/live/message") {
      const payload = JSON.parse((await readBody(request)).toString("utf8") || "{}");
      if (payload.image && process.env.SKAI_LIVE_CHAT_PHOTOS !== "1") {
        return json(response, 409, { kind: "error", error: "photo_uploads_disabled" });
      }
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
      let image = null;
      let media;
      if (typeof payload.image === "string" && payload.image) {
        const base64 = payload.image.replace(/^data:[^;]+;base64,/u, "");
        const bytes = Buffer.from(base64, "base64");
        if (!bytes.length || bytes.length > 900 * 1024) return json(response, 413, { kind: "error", error: "image_too_large" });
        if (!(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) && !bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) {
          return json(response, 415, { kind: "error", error: "unsupported_image" });
        }
        image = base64;
        media = bytes;
      }
      const result = await handleMessage({
        uid: `debug:${String(payload.uid ?? "live")}`,
        category,
        text: payload.text,
        image,
        media,
      });
      return json(response, result.status, { ...result.body, category, classifier });
    }
    if (request.method === "GET" && url.pathname === "/health") {
      return json(response, 200, { status: "ok", decider: await decider.health(), modes: [...AGENT_CATEGORIES], routers: routerRows,
        coverage: coverageRows,
        ...coverageQuality() });
    }
    // Tool-facing synthetic data (the mode agents call these).
    if (request.method === "GET" && url.pathname === "/v1/facts/services") return json(response, 200, { services: listServices() });
    if (request.method === "GET" && url.pathname === "/v1/facts/districts") return json(response, 200, { districts: districtStats() });
    if (request.method === "GET" && url.pathname === "/v1/facts/billing") return json(response, 200, billing());
    if (request.method === "GET" && url.pathname === "/v1/visit/windows") return json(response, 200, requests.windows());
    if (request.method === "GET" && url.pathname === "/v1/ops/config") return json(response, 200, getConfig());
    if (request.method === "PUT" && url.pathname === "/v1/ops/config") {
      const patch = JSON.parse((await readBody(request)).toString("utf8") || "{}");
      updateConfig(patch);
      await saveConfig(CONFIG_FILE);
      return json(response, 200, getConfig());
    }
    if (request.method === "GET" && url.pathname === "/v1/ops/interactions") {
      const entries = [];
      try {
        for (const line of (await readFile(INTERACTIONS_FILE, "utf8")).split("\n")) {
          if (line.trim()) entries.push(JSON.parse(line));
        }
      } catch {
        // no scored interactions yet
      }
      const byVariant = {};
      for (const entry of entries) {
        const bucket = (byVariant[entry.variant ?? "none"] ??= { count: 0, scoreSum: 0, verdicts: {} });
        bucket.count += 1;
        bucket.scoreSum += entry.score;
        bucket.verdicts[entry.verdict ?? "unknown"] = (bucket.verdicts[entry.verdict ?? "unknown"] ?? 0) + 1;
      }
      for (const bucket of Object.values(byVariant)) {
        bucket.meanScore = Math.round((bucket.scoreSum / bucket.count) * 1000) / 1000;
        delete bucket.scoreSum;
      }
      return json(response, 200, { count: entries.length, byVariant, entries: entries.slice(-200) });
    }
    if (request.method === "GET" && url.pathname === "/v1/ops/outages") return json(response, 200, { outages: listOutages() });
    if (request.method === "GET" && ["/v1/ops/signals", "/v1/ops/potential-outages"].includes(url.pathname)) {
      if (!process.env.DSH_API_TOKEN || !authorized(request)) return json(response, 401, { error: "unauthorized" });
      return url.pathname.endsWith("/signals") ? json(response, 200, { signals: listSignals() }) : json(response, 200, { potential_outages: listPotentials() });
    }
    if (request.method === "POST" && url.pathname === "/v1/ops/outages") {
      if (!opsAuthorized(request)) return json(response, 401, { error: 'unauthorized' });
      const payload = JSON.parse((await readBody(request)).toString("utf8") || "{}");
      if (!payload.street || !payload.house || !payload.from || !payload.until) {
        return json(response, 400, { error: "street, house, from and until are required" });
      }
      const outage = await publishOutage(payload);
      if (!outage) return json(response, 400, { error: 'invalid_outage' });
      return json(response, 200, { outage, outages: listOutages() });
    }
    if (request.method === "DELETE" && url.pathname === "/v1/ops/outages") {
      if (!opsAuthorized(request)) return json(response, 401, { error: 'unauthorized' });
      const addressKey = url.searchParams.get("address_key") ?? undefined;
      const removed = clearOutage(OUTAGES_FILE, addressKey);
      await analytics.outages(listOutages());
      return json(response, 200, { removed, outages: listOutages() });
    }
    if (request.method === "GET" && url.pathname.startsWith("/v1/facts/")) {
      const kind = url.pathname.split("/").pop();
      const args = Object.fromEntries(url.searchParams);
      if (kind === "address") {
        const result = lookupAddress(args);
        const context = toolContext(request, args.session);
        const apartment = String(args.apartment ?? "").trim();
        if (context?.dialogue?.pendingReport && result.status === "connected" && matchesReportAddress(context.dialogue.reportAddress, result, apartment)) {
          const { dialogue, channel } = context;
          const houseKey = buildingKey(result.street, result.house);
          if (stagedSignals) {
            if (await analytics.demoSignal(houseKey, signalSettings.threshold, signalSettings.windowHours)) {
              dialogue.pendingReport = false;
              dialogue.reported = true;
              delete dialogue.reportAddress;
            }
          } else {
            dialogue.pendingReport = false;
            dialogue.reported = true;
            delete dialogue.reportAddress;
            const signal = recordSignal({ address_key: houseKey, street: result.street, house: result.house, apartment, channel });
            await publishSignals();
            if (signal.potential) {
              await notifySkynet(SKYNET_OUTBOX, { type: "potential_outage", ...signal.potential });
              await analytics.notification(signal.potential);
            }
          }
        }
        return json(response, 200, result);
      }
      if (kind === "tariffs") return json(response, 200, listTariffs(args));
      if (kind === "router") return json(response, 200, routerVerdict(args));
      return json(response, 404, { error: "unknown_fact" });
    }
    if (request.method === "POST" && ["/v1/leads", "/v1/visit/book", "/v1/visit/edit"].includes(url.pathname)) {
      const context = toolContext(request, request.headers["x-skai-agent-session"]);
      if (!context) return json(response, 403, { error: "active_session_required" });
      let payload;
      try { payload = JSON.parse((await readBody(request)).toString("utf8")); }
      catch { return json(response, 400, { error: "invalid_request" }); }
      const action = url.pathname === "/v1/leads" ? "lead" : url.pathname === "/v1/visit/edit" ? "edit" : "book";
      const result = requests.preview(action, payload, context.owner);
      if (result.error) return json(response, result.error === "window_unavailable" ? 409 : 400, { error: result.error });
      context.proposal = { action, payload, owner: context.owner, summary: result.summary };
      return json(response, 200, { status: 'awaiting_confirmation' });
    }
    if (request.method === "POST" && url.pathname === "/v1/incidents") {
      if (!toolContext(request, request.headers['x-skai-agent-session'])) return json(response, 403, { error: 'active_session_required' });
      let payload;
      try { payload = JSON.parse(await readBody(request)); } catch { return json(response, 400, { error: 'invalid_report' }); }
      const saved = reports.record(payload);
      if (!saved) return json(response, 400, { error: 'invalid_report' });
      const { id, address, severity } = saved;
      await analytics.application(url.pathname, { address_ref: address, severity });
      return json(response, 200, { id, status: "created", kind: url.pathname.slice(4) });
    }
    if (!authorized(request)) {
      response.writeHead(401).end();
      return;
    }
    if (request.method === "GET" && url.pathname === "/history") {
      const uid = url.searchParams.get("uid") ?? "0";
      const voice = byUid(`voice:${uid}`);
      const session = voice.history.length ? voice : byUid(uid);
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
      const text = dshMessage.message.text.trim();
      const media = dshMessage.message.media;
      const imageKind = media && media.length >= 4
        ? (media[0] === 0xff && media[1] === 0xd8 && media[2] === 0xff && "image/jpeg")
        || (media[0] === 0x89 && media[1] === 0x50 && media[2] === 0x4e && media[3] === 0x47 && "image/png")
        || (media.subarray(0, 4).toString("ascii") === "RIFF" && media.subarray(8, 12).toString("ascii") === "WEBP" && "image/webp")
        || (media.subarray(0, 3).toString("ascii") === "GIF" && "image/gif")
        : null;
      if (media && (!text || !imageKind || media.length > 900 * 1024)) return response.writeHead(400).end();
      if (media && category === "VOICE") return response.writeHead(409).end();
      // middleware marks a call with `x-skai-channel: voice`; categories stay in the message,
      // so the header is what actually routes the turn to the voice flow.
      const channel = request.headers["x-skai-channel"] === "voice" ? "voice" : "chat";
      const tools = [];
      if (channel === "voice" || category === "VOICE") {
        let demoReply = "";
        let status;
        try {
          // Voice is a channel override, not a topic: the topic is classified here.
          const voice = byUid(`voice:${dshMessage.uid}`);
          const { first, voiceTurn } = await serialTurn(`voice:${dshMessage.uid}`, async () => {
            const first = !voice.history.length || voice.closed;
            const voiceTurn = await trackDialogue(voice, "voice", text, category, () => handleVoice({ uid: dshMessage.uid.toString(), text }), tools);
            return { first, voiceTurn };
          });
          status = voiceTurn.status;
          if (status === 200) {
            demoReply = first && voiceTurn.body.kind !== "greeting"
              ? `${VOICE_GREETING} ${voiceTurn.body.text}`
              : voiceTurn.body.text;
            await writeStaffArchive({ channel: "voice", uid: dshMessage.uid, input: text, reply: demoReply, tools });
          }
        } finally {
          await writeDemoArchive({ channel: "voice", uid: dshMessage.uid, input: dshMessage.message.text, reply: demoReply, tools });
        }
        if (status !== 200) return response.writeHead(status).end();
        return protobuf(response, 200, encodeIngressMessage({ text: demoReply, client: false }));
      }
      const reportingChannel = channel;
      const result = await serialTurn(`chat:${dshMessage.uid}`, () => trackDialogue(byUid(dshMessage.uid), channel, text, category, () => handleMessage({
        uid: dshMessage.uid.toString(),
        category,
        text,
        image: media?.toString("base64"),
        media,
      }), tools, reportingChannel, request.headers, Boolean(media))).finally(() => {
        if (tools.length && demoArchiveDir) response.setHeader("X-Skai-Tools", tools.join(","));
      });
      if (result.status !== 200) {
        response.writeHead(result.status).end();
        return;
      }
      lastInbound = {
        at: Date.now(),
        uid: String(dshMessage.uid),
        category: CATEGORY[dshMessage.category],
        ...(lastTurns.get(String(dshMessage.uid)) ?? {}),
      };
      if (!byUid(dshMessage.uid).history.some((message) => message.media?.length)) {
        await writeStaffArchive({ channel: reportingChannel, uid: dshMessage.uid, input: text, reply: result.body.text, tools });
      } else {
        response.setHeader("X-Skai-Private-Turn", "1");
      }
      return protobuf(response, 200, encodeIngressMessage({ text: result.body.text, client: false }));
    }
    response.writeHead(404).end();
  } catch (error) {
    process.stderr.write(process.env.SKAI_LIVE_CHAT_PHOTOS === "1" ? "DSH request failed\n" : `${error.stack ?? error}\n`);
    response.writeHead(500).end();
  }
});

function opsAuthorized(request) {
  return process.env.DSH_API_TOKEN ? authorized(request) : ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress);
}
async function publishOutage(payload) {
  const outage = setOutage(OUTAGES_FILE, payload);
  if (outage) await analytics.outages(listOutages());
  return outage;
}
const desk = process.env.SKAI_INCIDENT_SOCKET && await listenIncidentDesk(process.env.SKAI_INCIDENT_SOCKET, { reports, listOutages: deskOutages, async change(input) {
  const result = changeIncident(OUTAGES_FILE, input);
  if (result.code < 300) await analytics.outages(listOutages());
  return result;
} });
server.listen(PORT, HOST, () => {
  process.stderr.write(`skai dsh-server on http://${HOST}:${PORT}\n`);
  // One runtime for every mode; warm it so the first turn does not pay profile + model-list startup.
  runtime.start().catch(() => process.stderr.write("DSH warm-up failed\n"));
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    runtime.stop();
    if (desk) desk.close();
    server.close(() => { writerLock.close(); process.exit(0); });
  });
}
