import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { appendFile, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import WebSocket from 'ws'
import { encodeDshMessage } from '../../dsh-server/src/wire.js'

const project = fileURLToPath(new URL('../', import.meta.url))
const temp = await mkdtemp(join(tmpdir(), 'skai-admin-smoke-'))
const password = 'test-only-password'
const children = []
const sockets = []
let browser
const port = () => new Promise((resolve, reject) => {
  const server = createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address()
    server.close(() => resolve(port))
  })
  server.on('error', reject)
})
const run = (path, env) => {
  const child = spawn(process.execPath, [resolve(project, path)], { env: { PATH: process.env.PATH, SKAI_COVERAGE_FILE: join(temp, 'coverage.json'), ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', data => { output += data })
  child.stderr.on('data', data => { output += data })
  children.push({ child, logs: () => output })
  return child
}
async function wait(url) {
  for (let i = 0; i < 80; i++) {
    if (await fetch(url).then(r => r.ok).catch(() => false)) return
    await delay(50)
  }
  throw new Error(`Service did not start: ${url}`)
}

async function observeArchive(origin, headers) {
  const socket = new WebSocket(`${origin.replace('http:', 'ws:')}/admin/api/updates`, { headers: { ...headers, origin }, handshakeTimeout: 2000 })
  sockets.push(socket)
  const messages = []
  socket.on('message', message => messages.push(message.toString()))
  socket.on('error', error => messages.push(error.message))
  const [ready] = await once(socket, 'message', { signal: AbortSignal.timeout(2000) })
  assert.equal(ready.toString(), 'ready')
  return messages
}

try {
  const adminPort = await port(), dshPort = await port()
  const origin = `http://127.0.0.1:${adminPort}`
  const dsh = `http://127.0.0.1:${dshPort}`
  const api = `${origin}/admin/api`
  const analytics = join(temp, 'analytics')
  const conversations = join(temp, 'conversations')
  const token = 'test-transport-token'
  await mkdir(conversations)
  await mkdir(analytics)
  const bin = join(temp, 'fake-dsh')
  await writeFile(bin, `#!/bin/sh\nexec '${process.execPath}' '${join(project, 'test/fake-dsh.mjs')}'\n`, { mode: 0o700 })
  const deskSocket = join(temp, 'desk.sock')
  await mkdir(join(temp, 'state'))
  // Keep the CRM/signal fixtures stable while exercising promotion for an additional catalog building.
  await writeFile(join(temp, 'coverage.json'), JSON.stringify({ districts: [{ name: 'Тестовый', quarters: [{ name: 'А', houses: [{ street: 'Тестовая улица', house: '1', status: 'connected' }] }] }] }))
  const legacyWindow = { address_key: 'невский пр|28', from: '2000-01-01T01:00:00Z', until: '2000-01-01T02:00:00Z' }
  await writeFile(join(temp, 'state/outages.json'), JSON.stringify([legacyWindow, { ...legacyWindow, until: null }, { ...legacyWindow, address_key: 'PRIVATE_MARKER' }, { ...legacyWindow, from: 'PRIVATE_MARKER' }]))
  const startDsh = (port = dshPort) => run('../dsh-server/src/server.js', { SKAI_INCIDENT_SOCKET: deskSocket, PORT: String(port), HOST: '127.0.0.1', AGENT_CWD: temp, DSH_BIN: bin,
    SKAI_VAR_DIR: join(temp, 'private'), SKAI_OUTAGES_DIR: join(temp, 'state'), SKAI_ANALYTICS_DIR: analytics, SKAI_ADMIN_DEMO_SIGNAL: '1',
    SKAI_CONVERSATIONS_DIR: conversations, SKAI_ARCHIVE_CONVERSATIONS: '1', DSH_API_TOKEN: token })
  const primary = startDsh()
  run('.output/server/index.mjs', { SKAI_INCIDENT_SOCKET: deskSocket, NITRO_PORT: String(adminPort), NITRO_HOST: '127.0.0.1', NUXT_ADMIN_PASSWORD: password,
    SKAI_CRM_DIR: join(temp, 'live-private', 'crm'), NUXT_ANALYTICS_DIR: analytics, NUXT_SECURE_COOKIE: '0', NUXT_DEMO: '1', SKAI_CONVERSATIONS_DIR: conversations, SKAI_VIEW_CONVERSATIONS: '1', SKAI_STAFF_NETWORKS: '127.0.0.0/8' })
  await wait(`${api}/health`)
  await wait(`${dsh}/v1/ops/outages`)
  const page = await fetch(`${origin}/admin`)
  assert.equal(page.status, 200)
  const html = await page.text()
  assert.match(html, /SKAI/)
  const asset = html.match(/(?:href|src)="(\/admin\/_nuxt\/[^"<>]+\.js)"/)?.[1]
  assert.ok(asset)
  assert.equal((await fetch(`${origin}${asset}`)).status, 200)
  assert.equal((await fetch(`${api}/insights`)).status, 401)
  assert.equal((await fetch(`${api}/requests`)).status, 401)
  assert.equal((await fetch(`${api}/incidents`)).status, 401)
  assert.equal((await fetch(`${api}/incident-buildings?street=test&house=1`)).status, 401)
  assert.equal((await fetch(`${api}/incidents`, { method: 'POST' })).status, 401)
  assert.equal((await fetch(`${dsh}/v1/visit/edit`, { method: 'POST' })).status, 403)
  assert.equal((await fetch(`${api}/conversations`)).status, 401)
  const login = originHeader => fetch(`${api}/login`, { method: 'POST', headers: { origin: originHeader, 'content-type': 'application/json' }, body: JSON.stringify({ password }) })
  assert.equal((await login('http://other.example')).status, 403)
  const entered = await login(origin)
  assert.equal(entered.status, 200, await entered.clone().text())
  const cookie = entered.headers.get('set-cookie')
  assert.match(cookie, /Path=\/admin;.*HttpOnly;.*SameSite=Strict/i)
  const headers = { cookie: cookie.split(';')[0] }
  const upgradeDesk = await (await fetch(`${api}/incidents`, { headers })).json()
  assert.doesNotMatch(JSON.stringify(upgradeDesk), /PRIVATE_MARKER/)
  assert.match(upgradeDesk.outages[0].id, /^legacy_/)
  assert.deepEqual(upgradeDesk.outages.map(({ id, ...row }) => row), [{ ...legacyWindow, street: 'Невский проспект', house: '28', from: new Date(legacyWindow.from).toISOString(), until: new Date(legacyWindow.until).toISOString(), active: false }])
  const updates = `${api.replace('http:', 'ws:')}/updates`
  async function deniedUpgrade(headers, status, endpoint = updates) {
    const result = await new Promise((resolve, reject) => {
      const rejected = new WebSocket(endpoint, { headers, handshakeTimeout: 2000 })
      rejected.on('unexpected-response', (_, response) => { response.resume(); resolve(response.statusCode) })
      rejected.on('open', () => { rejected.close(); resolve(101) })
      rejected.on('error', reject)
    })
    assert.equal(result, status)
  }
  const socket = new WebSocket(updates, { headers: { ...headers, origin } })
  {
    const messages = []
    socket.on('message', message => messages.push(message.toString()))
    socket.on('error', error => messages.push(error.message))
    try {
      for (let i = 0; i < 100 && !messages.length; i++) await delay(20)
      assert.deepEqual(messages, ['ready'])
      await writeFile(join(analytics, 'events.tmp'), '')
      await rename(join(analytics, 'events.tmp'), join(analytics, 'events.jsonl'))
      for (let i = 0; i < 100 && messages.length < 2; i++) await delay(20)
      assert.deepEqual(messages, ['ready', 'insights-changed'])
      await deniedUpgrade({ origin }, 401)
      await deniedUpgrade({ ...headers, origin: 'http://other.example' }, 403)
      await deniedUpgrade({ ...headers, origin }, 404, `${updates}/unknown`)
    } finally { socket.close() }
  }
  const insights = async () => (await fetch(`${api}/insights`, { headers })).json()
  assert.equal((await insights()).network.demoAlert, null)
  let pageView
  if (process.env.SKAI_PLAYWRIGHT_MODULE) {
    const { chromium } = await import(process.env.SKAI_PLAYWRIGHT_MODULE)
    browser = await chromium.launch({ executablePath: process.env.SKAI_CHROME })
    pageView = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
    await pageView.addInitScript(() => {
      const NativeWebSocket = window.WebSocket
      window.WebSocket = class extends NativeWebSocket {
        constructor(...args) {
          super(...args)
          if (this.url.endsWith('/api/updates')) window.testCloseUpdates = () => this.close(4000, 'Test reconnect')
        }
      }
    })
    await pageView.goto(`${origin}/admin/`)
    await pageView.getByLabel('Пароль', { exact: true }).fill(password)
    await pageView.getByRole('button', { name: 'Войти' }).click()
    await pageView.getByText('Доля успешных диалогов').waitFor()
    await pageView.getByRole('img', { name: /График обращений.*за последний час/ }).waitFor()
    assert.equal(await pageView.getByText('Демо-сигнал', { exact: true }).count(), 0)
  }
  const voice = (uid, text) => fetch(`${dsh}/v1/voice/message`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ uid, text }) })
  assert.equal((await voice('address-only-test', 'Проверьте адрес на Невском проспекте, дом 28, квартира 17')).status, 200)
  assert.equal((await insights()).network.demoAlert, null)
  assert.equal((await voice('demo-test', 'Не работает интернет')).status, 200)
  assert.equal((await insights()).network.demoAlert, null)
  assert.equal((await voice('demo-test', 'На Невском проспекте, дом 28, квартира 17, не работает интернет')).status, 200)
  assert.equal((await fetch(`${dsh}/v1/live/message`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ uid: '101', text: 'Привет!', category: 'SALES' }) })).status, 200)
  assert.deepEqual((await (await fetch(`${api}/conversations`, { headers })).json()).threads, [])
  const transport = (category, uid, text, auth = token, target = dsh) => fetch(`${target}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/x-protobuf', ...(auth ? { authorization: `Bearer ${auth}` } : {}) }, body: encodeDshMessage({ category, uid, message: { text, client: true } }) })
  assert.equal((await transport('SALES', 101n, 'Привет!', '')).status, 401)
  const { decodeIngressMessage } = await import('../../dsh-server/src/wire.js')
  const realChat = await transport('SALES', 101n, 'Привет!')
  assert.equal(realChat.status, 200)
  assert.match(decodeIngressMessage(Buffer.from(await realChat.arrayBuffer())).text, /Здравствуйте! Я Скай/)
  assert.equal((await transport('VOICE', 103n, 'Не работает интернет')).status, 200)
  const archiveList = await fetch(`${api}/conversations`, { headers })
  assert.equal(archiveList.status, 200)
  assert.equal(archiveList.headers.get('cache-control'), 'no-store')
  const threads = (await archiveList.json()).threads
  const chat = threads.find(thread => thread.channel === 'chat')
  const detail = `${api}/conversations/${chat.id}`
  assert.equal((await fetch(detail)).status, 401)
  assert.equal((await (await fetch(detail, { headers })).json()).turns[0].user, 'Привет!')
  const voiceThread = threads.find(thread => thread.channel === 'voice')
  assert.match(JSON.stringify(await (await fetch(`${api}/conversations/${voiceThread.id}`, { headers })).json()), /не работает интернет/i)
  assert.equal((await fetch(`${detail}?before=invalid`, { headers })).status, 400)
  assert.equal((await insights()).network.demoAlert, null) // debug traffic is not a live conversation
  assert.equal((await transport('VOICE', 104n, 'Не работает интернет')).status, 200)
  assert.equal((await transport('VOICE', 104n, 'На Невском проспекте, дом 28, квартира 17')).status, 200)
  assert.equal((await insights()).network.demoAlert.address, 'невский проспект|28')
  const ops = (origin, path) => fetch(`${origin}/v1/ops/${path}`, { headers: { authorization: `Bearer ${token}` } })
  assert.equal((await fetch(`${dsh}/v1/ops/signals`)).status, 401)
  assert.deepEqual((await (await ops(dsh, 'potential-outages')).json()).potential_outages, [])
  assert.deepEqual((await (await ops(dsh, 'signals')).json()).signals, [])
  if (pageView) {
    await pageView.getByRole('alert').filter({ hasText: 'Невский проспект, 28' }).waitFor({ timeout: 7500 })
    const refreshed = pageView.waitForResponse(response => response.url().startsWith(`${api}/insights?`) && response.ok(), { timeout: 5000 })
    await pageView.evaluate(() => window.testCloseUpdates())
    await refreshed
    if (process.env.SKAI_SCREENSHOT) await pageView.screenshot({ path: process.env.SKAI_SCREENSHOT, fullPage: true })
    await pageView.setViewportSize({ width: 390, height: 844 })
    await pageView.getByRole('button', { name: 'Инциденты', exact: true }).click()
    await pageView.getByRole('heading', { name: 'Сообщения от агента' }).waitFor()
    await pageView.getByRole('list', { name: 'Демо-адреса' }).getByRole('button', { name: 'Лиговский проспект, 100' }).click()
    await pageView.getByRole('button', { name: 'Опубликовать аварию' }).click()
    await pageView.getByText(/Авария подтверждена: Лиговский/).waitFor()
    await pageView.getByRole('button', { name: 'Завершить аварию' }).click()
    await pageView.getByText(/Авария завершена: Лиговский/).waitFor()
    await pageView.getByRole('button', { name: 'Заявки и визиты', exact: true }).click()
    await pageView.getByRole('heading', { name: 'Заявки на подключение и визиты мастера' }).waitFor()
    assert.ok(await pageView.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    await pageView.getByRole('button', { name: 'Диалоги', exact: true }).click()
    await pageView.getByRole('button', { name: /^Чат · / }).click()
    await pageView.getByText('Привет!', { exact: true }).waitFor()
    await pageView.getByRole('button', { name: 'Выйти' }).click()
    await pageView.getByLabel('Пароль', { exact: true }).waitFor()
    await pageView.getByLabel('Пароль', { exact: true }).fill(password)
    await pageView.getByRole('button', { name: 'Войти' }).click()
    await pageView.getByText('Доля успешных диалогов').waitFor()
    const browserCookie = (await pageView.context().cookies(`${origin}/admin/`)).find(cookie => cookie.name === 'skai_admin_session')
    assert.ok(browserCookie)
    // Simulate logout in another tab while this tab's socket is disconnected.
    await pageView.evaluate(() => window.testCloseUpdates())
    assert.equal((await fetch(`${api}/logout`, { method: 'POST', headers: { origin, cookie: `${browserCookie.name}=${browserCookie.value}` } })).status, 200)
    await pageView.getByLabel('Пароль', { exact: true }).waitFor({ timeout: 6000 })
    console.log('Browser passed: live alert, reconnect refresh, mobile transcript navigation, logout, and rejected reconnect.')
  }
  const liveDshPort = await port()
  const liveDir = join(temp, 'live-analytics')
  const liveDsh = `http://127.0.0.1:${liveDshPort}`
  run('../dsh-server/src/server.js', { PORT: String(liveDshPort), HOST: '127.0.0.1', AGENT_CWD: temp, DSH_BIN: bin,
    SKAI_VAR_DIR: join(temp, 'live-private'), SKAI_OUTAGES_DIR: join(temp, 'live-state'), SKAI_ANALYTICS_DIR: liveDir, DSH_API_TOKEN: token, SKAI_DSH_TURN_TIMEOUT_MS: '500' })
  await wait(`${liveDsh}/v1/ops/outages`)
  for (const [i, [category, apartment]] of [['TECH_SUPPORT', 17], ['VOICE', 17], ['TECH_SUPPORT', 18], ['TECH_SUPPORT', 19]].entries()) {
    const uid = BigInt(200 + i)
    assert.equal((await transport(category, uid, 'После оплаты не работает интернет', token, liveDsh)).status, 200)
    assert.equal((await transport(category, uid, `На Невском проспекте, дом 28, квартира ${apartment}`, token, liveDsh)).status, 200)
  }
  assert.equal((await transport('SALES', 301n, 'TEST_LEAD', token, liveDsh)).status, 200)
  const getRows = async () => (await (await fetch(`${api}/requests`, { headers })).json()).rows
  assert.deepEqual(await getRows(), [])
  assert.equal((await transport('SALES', 301n, 'Да', token, liveDsh)).status, 200)
  assert.equal((await transport('TECH_SUPPORT', 302n, 'TEST_FAILURE', token, liveDsh)).status, 200)
  assert.equal((await transport('HUMAN', 303n, 'Позовите оператора', token, liveDsh)).status, 200)
  assert.equal((await transport('TECH_SUPPORT', 304n, 'TEST_FAILURE', token, liveDsh)).status, 200)
  assert.equal((await transport('TECH_SUPPORT', 304n, 'Повторите проверку', token, liveDsh)).status, 200)
  assert.equal((await transport('TECH_SUPPORT', 200n, 'Не работает интернет: на Невском проспекте, дом 28, квартира 20', token, liveDsh)).status, 200)
  assert.equal((await transport('TECH_SUPPORT', 308n, 'Не работает интернет', token, liveDsh)).status, 200)
  assert.equal((await transport('TECH_SUPPORT', 308n, 'На Лиговском проспекте, дом 100, квартира 21; проверяли на Невском', token, liveDsh)).status, 200)
  assert.equal((await transport('TECH_SUPPORT', 305n, 'TEST_VISIT', token, liveDsh)).status, 200)
  assert.equal((await getRows()).length, 1)
  await transport('TECH_SUPPORT', 305n, 'Нет', token, liveDsh)
  await transport('TECH_SUPPORT', 305n, 'Да', token, liveDsh)
  assert.equal((await getRows()).length, 1)
  await transport('TECH_SUPPORT', 305n, 'TEST_VISIT', token, liveDsh)
  const booked = await transport('TECH_SUPPORT', 305n, 'Да', token, liveDsh)
  const visitId = decodeIngressMessage(Buffer.from(await booked.arrayBuffer())).text.match(/visit_[\w-]+/)[0]
  await transport('TECH_SUPPORT', 305n, `TEST_EDIT ${visitId}`, token, liveDsh)
  assert.equal((await getRows()).find(r => r.id === visitId).apartment, '17')
  await transport('TECH_SUPPORT', 305n, 'Да', token, liveDsh)
  assert.equal((await transport('SALES', 306n, 'TEST_INVALID', token, liveDsh)).status, 200)
  const register = await fetch(`${api}/requests`, { headers })
  assert.equal(register.status, 200)
  assert.equal(register.headers.get('cache-control'), 'no-store')
  const { rows } = await register.json()
  assert.equal(rows.length, 2)
  assert.equal(rows.find(r => r.kind === 'visit').apartment, '19')
  assert.equal(rows.find(r => r.kind === 'lead').tariff_id, 'home-500')
  assert.ok(rows.every(r => r.phone === '+12025550100' && r.street === 'Невский проспект' && !Object.hasOwn(r, 'owner')))
  const concurrent = await Promise.all(['Проверьте скорость', 'Проверьте роутер'].map(text => transport('TECH_SUPPORT', 307n, text, token, liveDsh)))
  assert.deepEqual(concurrent.map(response => response.status), [200, 200])
  const { getInsights } = await import('../server/utils/insights.mjs')
  const live = await getInsights({ dir: liveDir, range: '24h', channel: 'all' })
  await transport('VOICE', 309n, 'Позовите оператора +12025550100', token, liveDsh)
  await transport('VOICE', 309n, 'Тестовая проблема +12025550100', token, liveDsh)
  assert.doesNotMatch(await readFile(join(temp, 'live-private/audit.jsonl'), 'utf8'), /12025550100/)
  assert.deepEqual(live.outcomes, { success: 2, failure: 1, handoff: 1, unknown: 8, total: 12, decided: 3, rate: 2 / 3 })
  assert.equal(live.network.active, 0)
  assert.equal(live.network.signals[0].count, 3)
  assert.equal(live.network.signals[0].flagged, true)
  assert.equal(live.network.notifications.length, 1)
  assert.doesNotMatch(await (await ops(liveDsh, 'potential-outages')).text(), /"apartments"|"note"/)
  const revoked = new WebSocket(updates, { headers: { ...headers, origin }, handshakeTimeout: 2000 })
  try {
    const [message] = await once(revoked, 'message', { signal: AbortSignal.timeout(2000) })
    assert.equal(message.toString(), 'ready')
    assert.equal((await fetch(`${api}/logout`, { method: 'POST', headers: { ...headers, origin } })).status, 200)
    const closed = once(revoked, 'close', { signal: AbortSignal.timeout(2000) })
    await writeFile(join(analytics, 'events.jsonl'), '')
    const [code] = await closed
    assert.equal(code, 1008)
  } finally { revoked.close() }
  await deniedUpgrade({ ...headers, origin }, 401)
  assert.equal((await fetch(`${api}/insights`, { headers })).status, 401)
  assert.equal((await fetch(detail, { headers })).status, 401)
  const disabledPort = await port()
  const disabledOrigin = `http://127.0.0.1:${disabledPort}`
  run('.output/server/index.mjs', { NITRO_PORT: String(disabledPort), NITRO_HOST: '127.0.0.1', NUXT_ADMIN_PASSWORD: password,
    NUXT_SECURE_COOKIE: '0', SKAI_CONVERSATIONS_DIR: conversations, SKAI_STAFF_NETWORKS: '127.0.0.0/8',
    SKAI_DEMO_CHAT_ARCHIVE: '0', SKAI_DEMO_CONVERSATIONS_DIR: join(temp, 'demo-conversations') })
  await wait(`${disabledOrigin}/admin/api/health`)
  const disabledLogin = await fetch(`${disabledOrigin}/admin/api/login`, { method: 'POST', headers: { origin: disabledOrigin, 'content-type': 'application/json' }, body: JSON.stringify({ password }) })
  assert.equal((await disabledLogin.clone().json()).conversations, false)
  assert.equal((await fetch(`${disabledOrigin}/admin/api/conversations`, { headers: { cookie: disabledLogin.headers.get('set-cookie').split(';')[0] } })).status, 404)
  if (pageView) {
    await pageView.goto(`${disabledOrigin}/admin/`)
    await pageView.getByLabel('Пароль', { exact: true }).fill(password)
    await pageView.getByRole('button', { name: 'Войти' }).click()
    await pageView.getByText('Данные о диалогах недоступны.', { exact: true }).waitFor()
    await pageView.getByRole('button', { name: 'Диалоги', exact: true }).click()
    await pageView.getByText('Архив недоступен.', { exact: false }).waitFor()
  }
  const restrictedOrigin = `http://127.0.0.1:${await port()}`
  run('.output/server/index.mjs', { NITRO_PORT: new URL(restrictedOrigin).port, NITRO_HOST: '127.0.0.1', NUXT_ADMIN_PASSWORD: password,
    NUXT_SECURE_COOKIE: '0', SKAI_CONVERSATIONS_DIR: conversations, SKAI_VIEW_CONVERSATIONS: '1', SKAI_STAFF_NETWORKS: '192.0.2.0/24', SKAI_ADMIN_TRAEFIK: '1', SKAI_ADMIN_PROXY_PEERS: '198.51.100.2/32' })
  await wait(`${restrictedOrigin}/admin/api/health`)
  const externalLogin = await fetch(`${restrictedOrigin}/admin/api/login`, { method: 'POST', headers: { origin: restrictedOrigin, 'content-type': 'application/json', 'x-real-ip': '192.0.2.5' }, body: JSON.stringify({ password }) })
  const externalCookie = externalLogin.headers.get('set-cookie').split(';')[0]
  assert.equal((await fetch(`${restrictedOrigin}/admin/api/insights`, { headers: { cookie: externalCookie } })).status, 200)
  assert.equal((await fetch(`${restrictedOrigin}/admin/api/conversations/${chat.id}`, { headers: { cookie: externalCookie, 'x-real-ip': '192.0.2.5' } })).status, 404)
  const noCapturePort = await port()
  const archivedBefore = (await readdir(conversations)).sort()
  const noCapture = `http://127.0.0.1:${noCapturePort}`
  run('../dsh-server/src/server.js', { PORT: String(noCapturePort), HOST: '127.0.0.1', AGENT_CWD: temp, DSH_BIN: bin,
    SKAI_VAR_DIR: join(temp, 'private-disabled'), SKAI_CONVERSATIONS_DIR: conversations, DSH_API_TOKEN: token })
  await wait(`${noCapture}/v1/ops/outages`)
  assert.equal((await transport('SALES', 108n, 'Привет!', token, noCapture)).status, 200)
  assert.deepEqual((await readdir(conversations)).sort(), archivedBefore)

  const demoOrigin = `http://127.0.0.1:${await port()}`
  const demoDshPort = await port()
  const demoDsh = `http://127.0.0.1:${demoDshPort}`
  const demoApi = `${demoOrigin}/admin/api`
  const demoDir = join(temp, 'demo-conversations')
  const demoConfig = { SKAI_DEMO_CONVERSATIONS_DIR: demoDir, SKAI_DEMO_CHAT_ARCHIVE: '1' }
  run('../dsh-server/src/server.js', { ...demoConfig, PORT: String(demoDshPort), HOST: '127.0.0.1', AGENT_CWD: temp, DSH_BIN: bin,
    SKAI_VAR_DIR: join(temp, 'demo-private'), DSH_API_TOKEN: token })
  await wait(`${demoDsh}/v1/ops/outages`)
  assert.equal((await transport('VOICE', 801n, 'Не сохранять', '', demoDsh)).status, 401)
  assert.equal((await transport('SALES', 802n, 'Привет!', token, demoDsh)).status, 200)
  assert.deepEqual(await readdir(demoDir), []) // middleware, not DSH, records widget chats
  assert.equal((await transport('VOICE', 803n, 'Не работает интернет', token, demoDsh)).status, 200)
  assert.equal((await transport('VOICE', 808n, 'TEST_EXIT', token, demoDsh)).status, 500)
  assert.equal((await readdir(demoDir)).length, 2) // already persisted before admin starts
  run('.output/server/index.mjs', { ...demoConfig,
    NITRO_PORT: new URL(demoOrigin).port, NITRO_HOST: '127.0.0.1', NUXT_ADMIN_PASSWORD: password, NUXT_SECURE_COOKIE: '0', SKAI_ADMIN_TRAEFIK: '1' })
  await wait(`${demoApi}/health`)
  assert.equal((await fetch(`${demoApi}/conversations`)).status, 401)
  const demoLogin = await fetch(`${demoApi}/login`, { method: 'POST', headers: { origin: demoOrigin, 'content-type': 'application/json' }, body: JSON.stringify({ password }) })
  assert.equal(demoLogin.status, 200)
  assert.equal((await demoLogin.json()).conversations, true)
  const demoHeaders = { cookie: demoLogin.headers.get('set-cookie').split(';')[0] }
  assert.equal((await fetch(`${demoApi}/conversations/${chat.id}`, { headers: demoHeaders })).status, 404)
  const demoThreads = (await (await fetch(`${demoApi}/conversations`, { headers: demoHeaders })).json()).threads
  assert.deepEqual(demoThreads.map(thread => thread.channel), ['voice', 'voice'])
  const staffLogin = await login(origin)
  const staffHeaders = { cookie: staffLogin.headers.get('set-cookie').split(';')[0] }
  const turns = []
  for (const { id } of demoThreads) {
    assert.equal((await fetch(`${demoApi}/conversations/${id}`)).status, 401)
    turns.push((await (await fetch(`${demoApi}/conversations/${id}`, { headers: demoHeaders })).json()).turns[0])
    assert.equal((await fetch(`${api}/conversations/${id}`, { headers: staffHeaders })).status, 404)
  }
  assert.deepEqual(turns.map(turn => turn.user).sort(), ['TEST_EXIT', 'Не работает интернет'])
  assert.equal(turns.find(turn => turn.user === 'TEST_EXIT').reply, '')
  assert.deepEqual((await readdir(conversations)).sort(), archivedBefore)
  const noTokenPort = await port()
  const noTokenDsh = `http://127.0.0.1:${noTokenPort}`
  const beforeNoToken = (await readdir(demoDir)).sort()
  run('../dsh-server/src/server.js', { ...demoConfig, PORT: String(noTokenPort), HOST: '127.0.0.1', AGENT_CWD: temp, DSH_BIN: bin,
    SKAI_CONVERSATIONS_DIR: conversations, SKAI_VAR_DIR: join(temp, 'demo-no-token-private'), SKAI_ARCHIVE_CONVERSATIONS: '1' })
  await wait(`${noTokenDsh}/v1/ops/outages`)
  assert.equal((await transport('VOICE', 804n, 'Привет!', '', noTokenDsh)).status, 200)
  const demoFiles = (await readdir(demoDir)).sort()
  const noTokenFiles = demoFiles.filter(entry => !beforeNoToken.includes(entry))
  assert.equal(noTokenFiles.length, 1)
  const noTokenDetail = await fetch(`${demoApi}/conversations/${noTokenFiles[0].slice(0, -6)}`, { headers: demoHeaders })
  assert.equal(noTokenDetail.status, 200)
  assert.equal((await noTokenDetail.json()).turns[0].user, 'Привет!')
  assert.deepEqual((await readdir(conversations)).sort(), archivedBefore)
  const dualPort = await port()
  const dualDsh = `http://127.0.0.1:${dualPort}`
  run('../dsh-server/src/server.js', { ...demoConfig, PORT: String(dualPort), HOST: '127.0.0.1', AGENT_CWD: temp, DSH_BIN: bin,
    SKAI_CONVERSATIONS_DIR: conversations, SKAI_VAR_DIR: join(temp, 'dual-private'), DSH_API_TOKEN: token, SKAI_ARCHIVE_CONVERSATIONS: '1' })
  await wait(`${dualDsh}/v1/ops/outages`)
  assert.equal((await transport('VOICE', 805n, 'TEST_TOOLS', token, dualDsh)).status, 200)
  const newStaffFiles = (await readdir(conversations)).filter(entry => !archivedBefore.includes(entry))
  assert.equal(newStaffFiles.length, 1)
  assert.deepEqual((await readdir(demoDir)).filter(entry => !demoFiles.includes(entry)), newStaffFiles)
  const dualDemoThreads = (await (await fetch(`${demoApi}/conversations`, { headers: demoHeaders })).json()).threads
  assert.deepEqual(dualDemoThreads.map(thread => `${thread.id}.jsonl`).sort(), [...demoFiles, ...newStaffFiles].sort())
  const toolsDetail = await (await fetch(`${demoApi}/conversations/${newStaffFiles[0].slice(0, -6)}`, { headers: demoHeaders })).json()
  assert.deepEqual(toolsDetail.turns[0].tools, ['skai_lookup_address', 'skai_router', 'skai_router'])
  assert.doesNotMatch(JSON.stringify(toolsDetail), /NOT_FOR_ARCHIVE|unregistered/)
  for (const [capture, view, expected] of [['1', '0', false], ['0', '1', true]]) {
    const overrideOrigin = `http://127.0.0.1:${await port()}`
    run('.output/server/index.mjs', { ...demoConfig, SKAI_DEMO_CHAT_ARCHIVE: capture, SKAI_VIEW_DEMO_CONVERSATIONS: view,
      NITRO_PORT: new URL(overrideOrigin).port, NITRO_HOST: '127.0.0.1', NUXT_ADMIN_PASSWORD: password, NUXT_SECURE_COOKIE: '0' })
    const overrideApi = `${overrideOrigin}/admin/api`
    await wait(`${overrideApi}/health`)
    const loggedIn = await fetch(`${overrideApi}/login`, { method: 'POST', headers: { origin: overrideOrigin, 'content-type': 'application/json' }, body: JSON.stringify({ password }) })
    assert.equal((await loggedIn.json()).conversations, expected)
    const cookie = loggedIn.headers.get('set-cookie').split(';')[0]
    assert.equal((await fetch(`${overrideApi}/conversations`, { headers: { cookie } })).status, expected ? 200 : 404)
  }
  if (pageView) {
    await pageView.goto(`${demoOrigin}/admin/`)
    await pageView.getByLabel('Пароль', { exact: true }).fill(password)
    await pageView.getByRole('button', { name: 'Войти' }).click()
    await pageView.getByRole('button', { name: 'Диалоги', exact: true }).click()
    await pageView.getByRole('button', { name: / · / }).first().click()
    await pageView.getByText('TEST_TOOLS', { exact: true }).waitFor()
    assert.equal(await pageView.getByRole('list', { name: 'Вызовы инструментов' }).getByRole('listitem').count(), 3)
  }

  const demoMessages = await observeArchive(demoOrigin, demoHeaders)
  const staffMessages = await observeArchive(origin, staffHeaders)
  const restrictedMessages = await observeArchive(restrictedOrigin, { cookie: externalCookie, 'x-real-ip': '192.0.2.5' })
  const changed = 'conversations-changed'
  const waitForChanges = async (messages, count) => {
    for (let i = 0; i < 100 && messages.filter(message => message === changed).length < count; i++) await delay(20)
    assert.equal(messages.filter(message => message === changed).length, count)
  }
  // The native DSH writer appends to the open demo conversation.
  assert.equal((await transport('VOICE', 805n, 'TEST_LIVE_APPEND', token, demoDsh)).status, 200)
  await waitForChanges(demoMessages, 1)
  assert.ok(!staffMessages.includes(changed))
  if (pageView) await pageView.getByText('TEST_LIVE_APPEND', { exact: true }).waitFor({ timeout: 4000 })

  // Middleware writes widget chat rows to this same volume and in this format.
  const widgetId = `chat-${'a'.repeat(64)}`
  const widgetFile = join(demoDir, `${widgetId}.jsonl`)
  const row = user => `${JSON.stringify({ at: new Date().toISOString(), user, reply: 'test reply' })}\n`
  await appendFile(widgetFile, row('TEST_NEW_CHAT'))
  await waitForChanges(demoMessages, 2)
  if (pageView) {
    await pageView.getByRole('button', { name: /^Чат · aaaaaaaaaa/ }).click()
    await pageView.getByText('TEST_NEW_CHAT', { exact: true }).waitFor({ timeout: 4000 })
    await pageView.evaluate(() => window.testCloseUpdates())
    await appendFile(widgetFile, row('TEST_AFTER_RECONNECT'))
    await pageView.getByText('TEST_AFTER_RECONNECT', { exact: true }).waitFor({ timeout: 5000 })
    await waitForChanges(demoMessages, 3)
    await appendFile(widgetFile, Array.from({ length: 25 }, (_, i) => row(`TEST_BATCH_${i}`)).join(''))
    await pageView.getByText('TEST_BATCH_24', { exact: true }).waitFor({ timeout: 4000 })
    await pageView.getByRole('button', { name: 'Более ранние сообщения' }).click()
    await pageView.getByText('TEST_NEW_CHAT', { exact: true }).waitFor({ timeout: 4000 })
    await appendFile(widgetFile, row('TEST_WHILE_BROWSING'))
    const showLatest = pageView.getByRole('button', { name: 'Проверить новые сообщения' })
    await showLatest.waitFor({ timeout: 4000 })
    assert.ok(await pageView.getByText('TEST_NEW_CHAT', { exact: true }).isVisible())
    await showLatest.click()
    await pageView.getByText('TEST_WHILE_BROWSING', { exact: true }).waitFor({ timeout: 4000 })
    await waitForChanges(demoMessages, 5)
  }
  const demoChangeCount = demoMessages.filter(message => message === changed).length
  assert.equal((await transport('SALES', 101n, 'TEST_STAFF_ONLY')).status, 200)
  await waitForChanges(staffMessages, 1)
  assert.ok(!restrictedMessages.includes(changed))
  assert.equal(demoMessages.filter(message => message === changed).length, demoChangeCount)
  assert.ok([...staffMessages, ...demoMessages, ...restrictedMessages].every(message => ['ready', 'heartbeat', 'insights-changed', changed].includes(message)))
  const readDesk = async () => {
    const response = await fetch(`${api}/incidents`, { headers: staffHeaders })
    assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store')
    return response.json()
  }
  const facts = async (street = 'Невский', house = '28') => (await (await fetch(`${dsh}/v1/facts/address?${new URLSearchParams({ street, house })}`)).json()).outage
  const submit = (body, source = origin) => fetch(`${api}/incidents`, { method: 'POST', headers: { ...staffHeaders, origin: source, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const input = { action: 'create', address_key: 'невский пр|28' }
  const lookup = query => fetch(`${api}/incident-buildings?${new URLSearchParams(query)}`, { headers: staffHeaders })
  assert.equal((await lookup({ street: 'Т' })).status, 400)
  assert.equal((await lookup({ street: 'Тестовая', house: '1', apartment: '1' })).status, 400)
  assert.equal((await lookup({ street: 'Тестовая', house: 'квартира 17' })).status, 400)
  assert.equal((await lookup({ street: 'Тестовая', house: '1 кв. 17' })).status, 400)
  const found = await lookup({ street: 'улица Тестовая', house: '1' })
  assert.equal(found.status, 200)
  assert.equal(found.headers.get('cache-control'), 'no-store')
  const generated = { address_key: 'тестовая ул|1', street: 'Тестовая улица', house: '1', district: 'Тестовый' }
  assert.deepEqual(await found.json(), { buildings: [generated], truncated: false })
  assert.deepEqual(await (await lookup({ street: 'Тесто' })).json(), { buildings: [generated], truncated: false })
  assert.deepEqual(await (await lookup({ street: 'Тестовая', house: '999' })).json(), { buildings: [], truncated: false })
  assert.equal((await submit(input, 'http://other.example')).status, 403)
  assert.equal((await submit({ ...input, address_key: 'unknown' })).status, 400)
  assert.equal((await submit({ ...input, until: new Date(0).toISOString() })).status, 400)
  assert.equal((await transport('VOICE', 901n, 'TEST_INCIDENT')).status, 200)
  const [report] = (await readDesk()).reports
  const reportedFacts = () => facts('Тестовая улица', '1')
  assert.equal(report.address_key, 'тестовая ул|1'); assert.equal(report.symptom, 'offline'); assert.equal(report.severity, 'high')
  assert.equal(report.street, generated.street); assert.equal(report.house, generated.house)
  assert.equal(await reportedFacts(), null)
  const promote = { action: 'promote', report_id: report.id }
  assert.equal((await submit({ ...promote, report_id: 'missing' })).status, 404)
  // Persistence failure must not publish the outage to the running agent.
  const scratch = join(temp, 'state/outages.json.tmp')
  await mkdir(scratch)
  assert.equal((await submit(promote)).status, 503)
  assert.equal(await reportedFacts(), null)
  assert.equal((await readDesk()).reports[0].incident_id, null)
  await rm(scratch, { recursive: true })
  assert.equal((await submit(input)).status, 201)
  assert.equal((await facts()).until, null)
  assert.equal((await submit(input)).status, 409)
  if (pageView) {
    await pageView.goto(`${origin}/admin/`)
    await pageView.context().addCookies([{ name: 'skai_admin_session', value: staffHeaders.cookie.split('=')[1], domain: '127.0.0.1', path: '/admin' }])
    await pageView.reload()
    await pageView.getByRole('button', { name: 'Инциденты', exact: true }).click()
    await pageView.getByLabel('Улица', { exact: true }).fill('Тесто')
    const suggestion = pageView.getByRole('list', { name: 'Найденные дома' }).getByRole('button', { name: /Тестовая улица, 1/ })
    await suggestion.click()
    const publish = pageView.getByRole('button', { name: 'Опубликовать аварию' })
    assert.ok(await publish.isEnabled())
    await pageView.getByLabel('Номер дома').fill('999')
    assert.ok(await publish.isDisabled())
    await pageView.getByText(/Дом не найден/).waitFor()
    await pageView.getByLabel('Номер дома').fill('1')
    await suggestion.click()
    await publish.click()
    await pageView.getByText('Авария подтверждена: Тестовая улица, 1.').waitFor()
  } else assert.equal((await submit({ action: 'create', address_key: generated.address_key })).status, 201)
  assert.equal((await reportedFacts()).until, null)
  const generatedIncident = (await readDesk()).outages.find(row => row.address_key === generated.address_key)
  assert.equal(generatedIncident.street, generated.street)
  assert.equal(generatedIncident.house, generated.house)
  if (pageView) {
    await pageView.getByRole('button', { name: 'Подтвердить по сообщению' }).click()
    await pageView.getByText('Связано с аварией', { exact: true }).waitFor()
  } else assert.equal((await submit(promote)).status, 200)
  const id = (await readDesk()).reports[0].incident_id
  assert.equal(id, generatedIncident.id)
  const opsSnapshot = await (await fetch(`${dsh}/v1/ops/outages`)).text()
  assert.ok(!opsSnapshot.includes(report.id) && !opsSnapshot.includes(id) && !opsSnapshot.includes('report_ids'))
  assert.equal((await reportedFacts()).eta_known, false)
  assert.equal((await readDesk()).reports[0].incident_id, id)
  assert.equal((await submit(promote)).status, 200)
  assert.equal(await facts('улица Ленина', '5'), null)
  const contender = startDsh(await port())
  assert.deepEqual(await once(contender, 'exit', { signal: AbortSignal.timeout(5000) }), [1, null])
  assert.ok(children.at(-1).logs().includes('DSH outage state already in use'))
  assert.equal((await readDesk()).reports[0].id, report.id)
  primary.kill('SIGKILL'); await once(primary, 'exit') // crash leaves a stale socket; the OS releases the state lock
  startDsh(); await wait(`${dsh}/v1/ops/outages`)
  assert.equal((await facts()).until, null)
  assert.equal((await reportedFacts()).until, null)
  const afterRestart = await readDesk()
  assert.equal(afterRestart.reports[0].id, report.id)
  assert.ok(afterRestart.outages.some(o => o.address_key === input.address_key && o.active))
  const before = Date.now()
  assert.equal((await submit({ action: 'finish', id })).status, 200)
  const finished = (await readDesk()).outages.find(o => o.id === id)
  assert.equal(finished.active, false)
  assert.ok(Date.parse(finished.until) >= before && Date.parse(finished.until) <= Date.now())
  assert.equal(await reportedFacts(), null)
  assert.equal((await submit(promote)).status, 200)
  assert.equal((await submit({ action: 'finish', id })).status, 409)
  assert.equal(await reportedFacts(), null)
  assert.ok(await facts()) // finishing a different building does not clear its incident
  console.log('Incident desk passed: open-ended creation, explicit promotion, failed write, completion and restart.')
  console.log('Admin smoke passed: live archive writes, demo/staff isolation, dialogue outcomes, network signals, and logout.')
} catch (error) {
  for (const child of children) console.error(child.logs())
  throw error
} finally {
  await browser?.close()
  for (const socket of sockets) socket.terminate()
  for (const { child } of children) child.kill()
  await rm(temp, { recursive: true, force: true })
}
