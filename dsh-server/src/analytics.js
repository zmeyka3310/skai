import { appendFile, mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isKnownBuildingKey } from "./synth.js";

const categories = ["SALES", "TECH_SUPPORT", "BILLING", "ABUSE", "END", "HUMAN"];
const intents = ["address_check", "tariffs", "router", "lead", "smalltalk", "other", "incident", "status", "troubleshooting", "lk_link", "charges", "payment", "tariff_change"];
const timings = (value) => Number.isFinite(value) && value >= 0 ? value : null;
const pick = (value, allowed) => allowed.includes(value) ? value : null;
const address = (value) => isKnownBuildingKey(value) ? value : null;
const validDate = (value) => typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
const demoBuilding = "невский пр|28";

export function analyticsWriter(dir, { demo = false, clock = () => new Date(), onError = () => {} } = {}) {
  // Serialize writes so snapshot replacements cannot race. Telemetry must not break a turn.
  let queue = Promise.resolve();
  const run = (write) => {
    if (!dir) return Promise.resolve();
    queue = queue.then(async () => {
      await mkdir(dir, { recursive: true });
      await write();
    }).catch(() => onError());
    return queue;
  };
  const event = (fields) => run(() => appendFile(join(dir, "events.jsonl"), `${JSON.stringify({ at: clock().toISOString(), ...fields })}\n`));
  const snapshot = (name, value) => run(async () => {
    const path = join(dir, name);
    await writeFile(`${path}.tmp`, JSON.stringify(value));
    await rename(`${path}.tmp`, path);
  });

  return {
    start() { return event({ type: "boot" }); },
    dialogue(id, channel, outcome) {
      if (!/^[0-9a-f-]{36}$/.test(id) || !["chat", "voice"].includes(channel) || !["success", "failure", "handoff", "unknown"].includes(outcome)) return;
      return event({ type: "dialogue", dialogue: id, channel, outcome });
    },
    turn(row) {
      const kind = pick(row.kind, ["agent", "voice_agent", "canned", "end", "voice_end", "end_guard", "rejected", "handoff", "voice_handoff_ask", "voice_handoff", "voice_greeting"]);
      if (!kind) return;
      return event({ type: "turn", channel: row.channel === "voice" || kind.startsWith("voice_") ? "voice" : "chat", kind,
        category: pick(row.category, categories), intent: pick(row.intent, intents),
        degraded: row.degraded === true, deciderMs: timings(row.deciderMs), agentMs: timings(row.agentMs),
        outcome: pick(row.outcome, ["error", "empty"]),
        finishReason: pick(row.finishReason, ["completed", "stop", "end_turn", "error", "length", "max_tokens", "timeout", "cancelled", "aborted"]) });
    },
    application(kind, payload) {
      return event({ type: kind === "/v1/leads" ? "lead" : "incident", address: address(payload.address_ref),
        tariff: pick(payload.tariff_id, ["start-200", "home-500", "gigabit-1000", "legacy-100"]),
        severity: pick(payload.severity, ["low", "medium", "high"]) });
    },
    visit(row) {
      const { date, from, to } = row.window ?? {};
      const time = (value) => typeof value === "string" && /^\d\d:\d\d$/.test(value) ? value : null;
      return event({ type: "visit", address: address(row.address_ref),
        date: typeof date === "string" && /^\d{4}-\d\d-\d\d$/.test(date) ? date : null, from: time(from), to: time(to) });
    },
    crm(channel) { return event({ type: "escalation", channel: channel === "voice" ? "voice" : "chat" }); },
    outages(rows) {
      return snapshot("outages.json", rows.flatMap((row) => {
        const key = address(row.address_key);
        const from = validDate(row.from);
        const until = validDate(row.until);
        return key && from && (row.until === null || until) ? [{ address: key, from, until, etaKnown: until !== null && row.eta_known === true }] : [];
      }));
    },
    signals(rows, threshold, windowHours) {
      const now = clock().toISOString();
      return snapshot("signals.json", rows.flatMap((row) => {
        const key = address(row.address_key);
        return key ? [{ address: key, count: row.apartment_count, threshold, windowHours,
          observedAt: validDate(row.observed_at) ?? now, flaggedAt: validDate(row.flagged_at) }] : [];
      }));
    },
    notification(row) {
      const key = address(row.address_key);
      if (key) return event({ type: "notification", channel: row.channel === "chat" ? "chat" : "voice", address: key, count: timings(row.apartment_count) });
    },
    async demoSignal(key, threshold, windowHours) {
      if (!demo || key !== demoBuilding || !dir) return false;
      // Stage threshold - 1 fictional observations, then count this test call as the last report.
      await snapshot("demo-alert.json", { address: "невский проспект|28", at: clock().toISOString(), count: threshold,
        threshold, windowHours });
      return true;
    },
  };
}
