import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { analyticsWriter } from '../../dsh-server/src/analytics.js'
import { lookupAddress } from '../../dsh-server/src/synth.js'
import { getInsights, aggregate } from '../server/utils/insights.mjs'
import { createSessions, lifetime } from '../server/utils/sessions.mjs'
import { conversationWriter } from '../../dsh-server/src/conversations.js'
import { listConversations, readConversation } from '../server/utils/conversations.mjs'
import { staffNetworks } from '../server/utils/staff-network.mjs'
import { updateReportAddress, matchesReportAddress } from '../../dsh-server/src/report-address.js'

const now = Date.parse('2026-11-28T14:00:00Z')
const at = hours => new Date(now + hours * 3600000).toISOString()
const building = 'невский проспект|28'

test('network address binding rejects unrelated streets and supports spoken split addresses', () => {
  const home = { street: 'Невский проспект', house: '28' }
  const track = (...utterances) => utterances.reduce(updateReportAddress, null)
  assert.equal(matchesReportAddress(track('На Невском проспекте', 'дом двадцать восемь', 'квартира семнадцать'), home, '17'), true)
  assert.equal(matchesReportAddress(track('На Невском проспекте, дом двадцать восемь, квартира семнадцать'), home, '17'), true)
  assert.equal(matchesReportAddress(track('На Невском проспекте, дом 28, квартира 17', 'квартира 19'), home, '17'), false)
  assert.equal(matchesReportAddress(track('Не на Невском, а на другой улице, дом 28, квартира 17'), home, '17'), false)
  assert.equal(matchesReportAddress(track('Проверяли на Невском, на Лиговском проспекте дом 28, квартира 17'), home, '17'), false)
  assert.equal(matchesReportAddress(track('Не работает интернет на Лиговском проспекте, дом 100, квартира 21; у соседа на Невском проспекте, дом 28, квартира 17 работает'), home, '17'), false)
  assert.equal(matchesReportAddress(track('На Невском проспекте, дом 28', 'На Лиговском', 'квартира 17'), home, '17'), false)
})

test('current versus previous windows, activity, channel attribution, and active outage cutoff', () => {
  const events = [
    { type: 'turn', kind: 'agent', at: at(-24), channel: 'chat', agentMs: 100 },
    { type: 'turn', kind: 'voice_agent', at: at(0), channel: 'voice', agentMs: 200 },
    { type: 'turn', kind: 'agent', at: at(-48), channel: 'chat' },
    { type: 'turn', kind: 'agent', at: at(1), channel: 'chat' },
    { type: 'lead', at: at(-1), tariff: 'home-500', address: building },
  ]
  const outages = [{ address: building, from: at(-2), until: at(0) }, { address: building, from: at(0), until: at(1) }]
  const all = aggregate({ events, outages }, { range: '24h', channel: 'all', now })
  assert.equal(all.counts.turns, 2)
  assert.equal(all.previous.turns, 1)
  assert.equal(all.counts.leads, 1)
  assert.equal(all.activity.at(-1).voice, 1)
  assert.equal(all.latency.chat.p95, 100)
  assert.equal(all.network.active, 1)
  const voice = aggregate({ events, outages }, { range: '24h', channel: 'voice', now })
  assert.equal(voice.counts.leads, 0)
  assert.equal(voice.counts.turns, 1)
  assert.equal(voice.network.active, 1)
})

test('network analytics accepts numbered registry streets and does not expose apartment-qualified keys', () => {
  const address = '1-я линия (тестовый № 2)|28'
  const row = { address, from: at(-1), until: null }
  const withBlock = `${address} к 2`
  const outages = [row, { ...row, address: withBlock }, ...['|17', ' кв. 17', 'кв.17'].map(suffix => ({ ...row, address: `${address}${suffix}` }))]
  const result = aggregate({ outages }, { range: '24h', channel: 'all', now })
  assert.deepEqual(result.network.outages.map(row => row.address), [address, withBlock])
})

test('dialogues use the latest observation, exclude handoffs and unknowns from rate, and never expose correlation keys', () => {
  const row = (dialogue, offset, outcome, channel = 'chat') => ({ type: 'dialogue', dialogue, at: at(offset), outcome, channel })
  const events = [row('one', -1, 'success'), row('one', -2, 'failure'), row('two', -3, 'failure'), row('three', -2, 'handoff'),
    row('four', -2, 'unknown', 'voice'), row('old', -30, 'success'), { type: 'turn', kind: 'agent', at: at(-1), channel: 'chat' }]
  const all = aggregate({ events }, { range: '24h', channel: 'all', now })
  assert.deepEqual(all.outcomes, { success: 1, failure: 1, handoff: 1, unknown: 1, total: 4, decided: 2, rate: .5 })
  assert.equal(all.dialogueActivity.reduce((sum, slot) => sum + slot.chat + slot.voice, 0), 1)
  assert.doesNotMatch(JSON.stringify(all), /"dialogue":/)
  assert.equal(aggregate({ events }, { range: '24h', channel: 'voice', now }).outcomes.rate, null)
})

test('Overview dialogue chart uses twelve five-minute buckets regardless of reporting period', () => {
  const dialogue = (id, offset, channel) => ({ type: 'dialogue', dialogue: id, at: at(offset), channel, outcome: 'unknown' })
  const events = [dialogue('old', -2, 'chat'), dialogue('edge', -1, 'chat'), dialogue('same', -0.5, 'voice'), dialogue('same', 0, 'voice')]
  const snapshot = (range, channel, time = now) => aggregate({ events }, { range, channel, now: time })
  const day = snapshot('24h', 'all')
  assert.equal(day.outcomes.total, 3)
  assert.deepEqual(day.dialogueActivity, snapshot('30d', 'all').dialogueActivity)
  assert.equal(day.dialogueActivity.length, 12)
  assert.equal(Date.parse(day.dialogueActivity[1].at) - Date.parse(day.dialogueActivity[0].at), 300000)
  assert.equal(day.dialogueActivity[0].chat, 1)
  assert.equal(day.dialogueActivity[11].voice, 1)
  assert.equal(snapshot('24h', 'chat').dialogueActivity[11].voice, 0)
  assert.equal(day.refreshAfterMs, 15000)
  assert.equal(snapshot('24h', 'all', now + 1).dialogueActivity[0].chat, 0)
})

test('snapshots identify the next time-driven transition without a write', () => {
  const options = { range: '24h', channel: 'all', now }
  const outages = [{ address: building, from: at(1), until: at(2) }]
  const signals = [{ address: building, observedAt: at(-1), windowHours: 4 }]
  const snapshot = hours => aggregate({ outages, signals }, { ...options, now: Date.parse(at(hours)) })
  assert.equal(snapshot(0).network.outages[0].status, 'scheduled')
  assert.equal(snapshot(0).refreshAfterMs, 3600000)
  assert.equal(snapshot(1).network.active, 1)
  assert.equal(snapshot(1).refreshAfterMs, 3600000)
  assert.equal(snapshot(2).network.outages[0].status, 'ended')
  assert.equal(snapshot(2).refreshAfterMs, 3600000)
  assert.equal(snapshot(3).network.signals[0].stale, true)
  assert.equal(snapshot(26).refreshAfterMs, null)
  const demoAlert = { at: at(-1), address: building }
  assert.equal(aggregate({ demoAlert }, { ...options, demo: true }).refreshAfterMs, 3600000)
  assert.equal(aggregate({ demoAlert }, { ...options, demo: true, now: Date.parse(at(1)) }).network.demoAlert, null)
})

test('an open incident stays active on Overview until a real finish is recorded', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'skai-open-incident-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const writer = analyticsWriter(dir)
  const outage = { address_key: 'невский пр|28', from: at(-100), until: null, eta_known: false }
  const snapshot = async () => (await getInsights({ dir, range: '24h', channel: 'all', now })).network
  await writer.outages([outage]); const open = await snapshot()
  assert.equal(open.active, 1); assert.equal(open.outages[0].until, null); assert.equal(open.outages[0].etaKnown, false)
  await writer.outages([{ ...outage, until: at(0) }]); const finished = await snapshot()
  assert.equal(finished.active, 0); assert.equal(finished.outages[0].status, 'ended'); assert.equal(finished.outages[0].until, at(0))
})

test('projection is allowlisted; demo alert is isolated; missing and malformed files are reported', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'skai-insights-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const live = () => getInsights({ dir, range: '24h', channel: 'all', now })
  assert.equal((await live()).sources.events, 'missing')
  const writer = analyticsWriter(dir, { demo: true, clock: () => new Date(now) })
  const known = 'невский пр|28'
  assert.equal(lookupAddress({ street: 'Невский проспект', house: '28' }).address_ref,
    lookupAddress({ street: 'проспект Невский', house: '28' }).address_ref)
  await writer.turn({ kind: 'voice_agent', uid: 'PRIVATE_MARKER', text: 'PRIVATE_MARKER', intent: 'PRIVATE_MARKER' })
  await writer.application('/v1/leads', { address_ref: known, tariff_id: 'home-500', contact: 'PRIVATE_MARKER', summary: 'PRIVATE_MARKER' })
  await writer.signals([{ address_key: known, apartment_count: 2, apartments: ['PRIVATE_MARKER'] }], 3, 24)
  await writer.outages([{ address_key: known, from: at(-1), until: at(1), scope: 'PRIVATE_MARKER' },
    { address_key: 'private source|28 apartment 17', from: at(-1), until: at(1) }])
  assert.equal(await writer.demoSignal('улица другая|1', 3, 24), false)
  assert.equal(await writer.demoSignal('невский пр|28', 3, 24), true)
  assert.doesNotMatch((await Promise.all(['events.jsonl', 'outages.json', 'signals.json'].map(name => readFile(join(dir, name), 'utf8')))).join(''), /PRIVATE_MARKER/)
  const liveResult = await live()
  assert.equal(liveResult.network.active, 1)
  assert.doesNotMatch(JSON.stringify(liveResult), /private source|apartment 17/)
  assert.equal(liveResult.network.demoAlert, null)
  assert.equal(liveResult.network.signals[0].count, 2)
  const demo = await getInsights({ dir, demo: true, range: '24h', channel: 'all', now })
  assert.equal(demo.network.demoAlert.address, building)
  assert.equal(demo.network.signals[0].count, 3)
  assert.equal(demo.network.notifications.some(row => row.address === building), false)
  await writeFile(join(dir, 'outages.json'), '[')
  assert.equal((await live()).sources.outages, 'partial')
})

test('sessions are expiring, revocable, and enforce configured password and throttling', () => {
  let clock = now
  const sessions = createSessions(() => clock)
  const password = 'test-only-password'
  assert.equal(sessions.login('', '').status, 503)
  for (let i = 0; i < 12; i++) assert.equal(sessions.login('wrong', password).status, 401)
  assert.equal(sessions.login(password, password).status, 429)
  assert.equal(sessions.login(password, password, 'another-client').status, 200)
  clock += 60_000
  const first = sessions.login(password, password)
  assert.ok(sessions.verify(first.token))
  sessions.revoke(first.token)
  assert.ok(!sessions.verify(first.token))
  const second = sessions.login(password, password)
  clock += lifetime * 1000
  assert.ok(!sessions.verify(second.token))
})

test('private archive separates channels and returns earlier pages without overlap', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'skai-conversations-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const archive = conversationWriter(dir)
  await Promise.all(Array.from({ length: 30 }, (_, i) => archive({ channel: 'chat', uid: 'test-identity', input: `test-${i}`, reply: 'ответ' })))
  await archive({ channel: 'voice', uid: 'test-identity', input: 'voice', reply: '<script>escaped by UI</script>' })
  const { threads } = await listConversations(dir, 1)
  assert.equal(threads.length, 2)
  assert.doesNotMatch(JSON.stringify(threads), /test-identity|test-29/)
  const chat = threads.find(row => row.channel === 'chat')
  const first = await readConversation(dir, chat.id)
  assert.equal(first.turns.length, 25)
  assert.equal(first.turns[0].user, 'test-29')
  const second = await readConversation(dir, chat.id, first.next)
  assert.deepEqual(second.turns.map(row => row.user), ['test-4', 'test-3', 'test-2', 'test-1', 'test-0'])
  assert.equal(second.next, null)
  assert.equal(await readConversation(dir, '../events'), null)
  const alias = `chat-${'0'.repeat(64)}`
  await symlink(join(dir, `${chat.id}.jsonl`), join(dir, `${alias}.jsonl`))
  assert.equal(await readConversation(dir, alias), null)
  assert.equal((await listConversations(dir, 1)).threads.length, 2)
})

test('archive staff allowlist accepts explicit IPv4/IPv6 ranges and fails closed', () => {
  const staff = staffNetworks('192.0.2.0/27, 2001:db8::/64')
  assert.equal(staff('192.0.2.31'), true)
  assert.equal(staff('192.0.2.32'), false)
  assert.equal(staff('2001:db8::1'), true)
  assert.equal(staff(''), false)
  assert.equal(staffNetworks('192.0.2.0/24, garbage'), null)
  assert.equal(staffNetworks('0.0.0.0/0'), null)
  assert.equal(staffNetworks(''), null)
})
