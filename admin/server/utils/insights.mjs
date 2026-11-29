import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { demoData } from './demo-data.mjs'

const hour = 3600000
export const ranges = { '24h': [24, 12], '7d': [168, 14], '30d': [720, 15] }
export const channels = ['all', 'chat', 'voice']
const types = ['turn', 'lead', 'incident', 'escalation', 'visit', 'notification', 'dialogue']
const kinds = ['agent', 'voice_agent', 'canned', 'end', 'voice_end', 'end_guard', 'rejected', 'handoff', 'voice_handoff', 'voice_handoff_ask', 'voice_greeting']
const categories = ['SALES', 'TECH_SUPPORT', 'BILLING', 'ABUSE', 'END', 'HUMAN']
const finishes = ['completed', 'stop', 'end_turn', 'error', 'length', 'max_tokens', 'timeout', 'cancelled', 'aborted']
const intents = ['address_check', 'tariffs', 'router', 'lead', 'smalltalk', 'other', 'incident', 'status', 'troubleshooting', 'lk_link', 'charges', 'payment', 'tariff_change']
const tariffs = ['start-200', 'home-500', 'gigabit-1000', 'legacy-100']
// DSH only writes registered buildings. Keep accepting numbered streets and locality qualifiers.
const address = (value) => typeof value === 'string' && /^[\p{L}\d ().№-]{1,80}\|\d{1,5}\p{L}?(?: *(?:[/.-]|к(?:орп(?:ус)?\.?)?|с(?:тр(?:оение)?\.?)?) *\d{1,5}\p{L}?| +лит(?:ера)?\.? *\p{L})?$/iu.test(value) ? value : null
const number = (value) => Number.isFinite(value) && value >= 0 ? value : null
const pick = (value, allowed) => allowed.includes(value) ? value : null
const timestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null
const iso = value => new Date(value).toISOString()
const array = v => Array.isArray(v) ? v : []

// Snapshot reads have bounded I/O, even on a long-lived volume.
async function source(dir, file, limit, jsonl = false) {
  if (!dir) return { rows: null, state: 'missing' }
  let fd
  try {
    fd = await open(join(dir, file), 'r')
    const { size } = await fd.stat()
    const offset = Math.max(0, size - limit)
    if (offset && !jsonl) return { rows: null, state: 'partial' }
    const { buffer, bytesRead } = await fd.read(Buffer.alloc(size - offset), 0, size - offset, offset)
    const text = buffer.toString('utf8', 0, bytesRead)
    if (!jsonl) return { rows: JSON.parse(text), state: 'ok' }
    let state = offset || bytesRead !== size - offset ? 'partial' : 'ok'
    const lines = text.split('\n')
    if (offset) lines.shift()
    const rows = []
    for (const line of lines) {
      if (!line.trim()) continue
      try { rows.push(JSON.parse(line)) } catch { state = 'partial' }
    }
    return { rows, state }
  } catch (error) {
    return { rows: null, state: error.code === 'ENOENT' ? 'missing' : 'partial' }
  } finally {
    await fd?.close()
  }
}

function aggregateRows(rows) {
  const counts = { turns: 0, chat: 0, voice: 0, leads: 0, incidents: 0, high: 0, escalations: 0, visits: 0,
    canned: 0, agent: 0, endGuard: 0, rejected: 0, degraded: 0, failures: 0 }
  for (const row of rows) {
    if (row.type === 'turn') {
      counts.turns++
      if (row.channel === 'chat' || row.channel === 'voice') counts[row.channel]++
      if (row.kind === 'canned' || row.kind === 'end_guard') counts.canned++
      if (row.kind === 'agent' || row.kind === 'voice_agent') counts.agent++
      if (row.kind === 'end_guard') counts.endGuard++
      if (row.kind === 'rejected') counts.rejected++
      if (row.degraded === true) counts.degraded++
      if (row.outcome === 'error' || row.outcome === 'empty' || ['error', 'timeout'].includes(row.finishReason)) counts.failures++
    }
    if (row.type === 'lead') counts.leads++
    if (row.type === 'incident') { counts.incidents++; if (row.severity === 'high') counts.high++ }
    if (row.type === 'escalation') counts.escalations++
    if (row.type === 'visit') counts.visits++
  }
  return counts
}

function ranked(rows, label, count = 8) {
  const map = new Map()
  for (const row of rows) {
    const key = label(row)
    if (key) map.set(key, (map.get(key) ?? 0) + 1)
  }
  return [...map].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label)).slice(0, count)
}

function percentile(rows, field) {
  const values = rows.map(row => number(row[field])).filter(value => value !== null).sort((a, b) => a - b)
  const pick = p => values.length ? Math.round(values[Math.ceil(p * values.length) - 1]) : null
  return { p50: pick(.5), p95: pick(.95), samples: values.length }
}

function dialogueOutcomes(rows) {
  const latest = new Map()
  const outcomes = { success: 0, failure: 0, handoff: 0, unknown: 0 }
  for (const row of rows) {
    if (row.type !== 'dialogue' || !['chat', 'voice'].includes(row.channel) || !Object.hasOwn(outcomes, row.outcome) || typeof row.dialogue !== 'string') continue
    const id = `${row.channel}:${row.dialogue}`
    const at = timestamp(row.at)
    if (!latest.has(id) || latest.get(id).at <= at) latest.set(id, { at, outcome: row.outcome, channel: row.channel })
  }
  for (const row of latest.values()) outcomes[row.outcome]++
  const decided = outcomes.success + outcomes.failure
  return { ...outcomes, total: latest.size, decided, rate: decided ? outcomes.success / decided : null, latest }
}

export function aggregate(data, { range, channel, now, demo = false, sources = {} }) {
  const [hours, bins] = ranges[range]
  const duration = hours * hour
  const step = duration / bins
  const start = now - duration
  let nextChange = Infinity
  const changesAt = at => { if (at > now && at < nextChange) nextChange = at }
  const network = []
  const current = []
  const previous = []
  const slots = Array.from({ length: bins }, (_, i) => ({ at: iso(start + i * step), chat: 0, voice: 0, leads: 0 }))
  for (const row of array(data.events)) {
    if (!row || !types.includes(row.type)) continue
    const at = timestamp(row.at)
    if (at === null || at < start - duration) continue
    if (!demo && (row.type === 'notification' || channel === 'all' || row.channel === channel)) {
      changesAt(at)
      changesAt(at + duration + 1)
      changesAt(at + 2 * duration + 1)
    }
    if (at > now) continue
    if (row.type === 'notification' && at >= start) network.push(row)
    if (channel !== 'all' && row.channel !== channel) continue
    if (at < start) { previous.push(row); continue }
    current.push(row)
    const slot = slots[Math.min(bins - 1, Math.floor((at - start) / step))]
    if (row.type === 'turn' && (row.channel === 'chat' || row.channel === 'voice')) slot[row.channel]++
    if (row.type === 'lead') slot.leads++
  }
  const turns = current.filter(row => row.type === 'turn')
  const leads = current.filter(row => row.type === 'lead')
  const visits = current.filter(row => row.type === 'visit')
  const { latest, ...outcomes } = dialogueOutcomes(current)
  const dialogueStart = now - hour
  const dialogueStep = hour / 12
  const dialogueActivity = Array.from({ length: 12 }, (_, i) => ({ at: iso(dialogueStart + i * dialogueStep), chat: 0, voice: 0 }))
  for (const row of latest.values()) {
    if (row.at < dialogueStart) continue
    const bucket = Math.min(11, Math.floor((row.at - dialogueStart) / dialogueStep))
    dialogueActivity[bucket][row.channel]++
    // Coalesce nearby bucket transitions so a busy hour does not trigger a snapshot per dialogue.
    if (!demo) changesAt(Math.max(now + 15_000, row.at + hour - bucket * dialogueStep + 1))
  }
  const order = (a, b) => timestamp(b.at) - timestamp(a.at)
  const outages = array(data.outages).flatMap(row => {
    const key = address(row?.address)
    const from = timestamp(row?.from), until = timestamp(row?.until)
    if (!key || from === null || (row.until !== null && (until === null || until < from || until <= start))) return []
    changesAt(from)
    if (until !== null) { changesAt(until); changesAt(until + duration) }
    return [{ address: key, from: iso(from), until: until === null ? null : iso(until), etaKnown: until !== null && row.etaKnown === true,
      status: now < from ? 'scheduled' : until === null || now < until ? 'active' : 'ended' }]
  })
  const latestDemo = timestamp(data.demoAlert?.at)
  if (demo && latestDemo !== null && address(data.demoAlert.address)) {
    changesAt(latestDemo)
    changesAt(latestDemo + 2 * hour)
  }
  const demoAlert = demo && latestDemo !== null && now - latestDemo < 2 * hour && now >= latestDemo && address(data.demoAlert.address)
    ? { at: iso(latestDemo), address: address(data.demoAlert.address), count: number(data.demoAlert.count), threshold: number(data.demoAlert.threshold) }
    : null
  const signals = array(data.signals).flatMap(row => {
    const key = address(row?.address)
    const observed = timestamp(row?.observedAt)
    if (!key || observed === null) return []
    const staleAt = observed + (number(row.windowHours) ?? 0) * hour
    if (!demo) changesAt(staleAt)
    return [{ address: key, observedAt: iso(observed), count: number(row.count), threshold: number(row.threshold),
      flagged: timestamp(row.flaggedAt) !== null, stale: now >= staleAt }]
  }).sort((a, b) => Number(a.stale) - Number(b.stale) || (b.count ?? 0) - (a.count ?? 0)).slice(0, 16)
  if (demoAlert) {
    const index = signals.findIndex(row => row.address === demoAlert.address)
    if (index !== -1) signals.splice(index, 1)
    signals.unshift({ address: demoAlert.address, observedAt: demoAlert.at, count: demoAlert.count, threshold: demoAlert.threshold, flagged: true, stale: false })
  }

  return {
    demo, generatedAt: iso(now), refreshAfterMs: Number.isFinite(nextChange) ? nextChange - now : null, sources, channel, range,
    outcomes, dialogueActivity,
    counts: aggregateRows(current), previous: aggregateRows(previous), activity: slots,
    topics: ranked(turns, row => pick(row.category, categories)), intents: ranked(turns, row => pick(row.intent, intents)),
    tariffs: ranked(leads, row => pick(row.tariff, tariffs)), buildings: ranked(current.filter(row => ['lead', 'incident'].includes(row.type)), row => address(row.address)),
    bookings: ranked(visits, row => /^\d\d:\d\d$/.test(row.from) && /^\d\d:\d\d$/.test(row.to) ? `${row.from}–${row.to}` : null),
    latency: { decider: percentile(turns, 'deciderMs'), chat: percentile(turns.filter(row => row.channel === 'chat'), 'agentMs'), voice: percentile(turns.filter(row => row.channel === 'voice'), 'agentMs') },
    recent: turns.sort(order).slice(0, 24).map(row => ({ at: iso(timestamp(row.at)), channel: pick(row.channel, channels.slice(1)), kind: pick(row.kind, kinds),
      category: pick(row.category, categories), intent: pick(row.intent, intents), agentMs: number(row.agentMs), deciderMs: number(row.deciderMs), finish: pick(row.finishReason, finishes) })),
    network: { active: outages.filter(row => row.status === 'active').length, outages: outages.sort((a, b) => ['active', 'scheduled', 'ended'].indexOf(a.status) - ['active', 'scheduled', 'ended'].indexOf(b.status)).slice(0, 30),
      signals, demoAlert, notifications: network.sort(order).slice(0, 20).map(row => ({ at: iso(timestamp(row.at)), address: address(row.address), count: number(row.count) })) },
  }
}

export async function getInsights({ dir, demo, range, channel, now = Date.now() }) {
  if (demo) {
    const alert = await source(dir, 'demo-alert.json', 16_384)
    return aggregate({ ...demoData(now), demoAlert: alert.rows }, { range, channel, now, demo })
  }
  const [events, outages, signals] = await Promise.all([
    source(dir, 'events.jsonl', 8 * 1024 * 1024, true), source(dir, 'outages.json', 512 * 1024), source(dir, 'signals.json', 512 * 1024),
  ])
  return aggregate({ events: events.rows, outages: outages.rows, signals: signals.rows }, { range, channel, now,
    sources: { events: events.state === 'ok' && !events.rows.some(row => row?.type === 'boot' && timestamp(row.at) !== null && timestamp(row.at) <= now - 2 * ranges[range][0] * hour) ? 'partial' : events.state,
      outages: outages.state === 'ok' && !Array.isArray(outages.rows) ? 'partial' : outages.state,
      signals: signals.state === 'ok' && !Array.isArray(signals.rows) ? 'partial' : signals.state } })
}
