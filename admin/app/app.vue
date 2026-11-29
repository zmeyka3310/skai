<script setup lang="ts">
import { ChartNoAxesCombined, ClipboardList, FlaskConical, Gauge, LayoutGrid, LogOut, RefreshCw, MessagesSquare, RadioTower } from 'lucide-vue-next'

type Insights = Awaited<ReturnType<typeof import('../server/utils/insights.mjs').getInsights>>
const config = useRuntimeConfig()
const base = config.app.baseURL
const authenticated = ref<boolean | null>(null)
const password = ref('')
const loginError = ref('')
const submitting = ref(false)
const loading = ref(false)
const loadError = ref(false)
const data = shallowRef<Insights | null>(null)
const demoMode = ref(false)
const conversationsEnabled = ref(false)
const archiveRevision = ref(0)
const deskRevision = ref(0)
const range = ref('24h')
const channel = ref('all')
const view = ref('overview')
let activeRequest: AbortController | undefined
let socket: WebSocket | undefined
let reconnect: ReturnType<typeof setTimeout> | undefined
let watchdog: ReturnType<typeof setTimeout> | undefined
let timeRefresh: ReturnType<typeof setTimeout> | undefined
let reconnectDelay = 1000
let refreshPending = false
let connectionGeneration = 0

const navigation = [
  { id: 'overview', label: 'Обзор', icon: LayoutGrid },
  { id: 'requests', label: 'Заявки и визиты', icon: ClipboardList },
  { id: 'incidents', label: 'Инциденты', icon: RadioTower },
  { id: 'demand', label: 'Спрос и визиты', icon: ChartNoAxesCombined },
  { id: 'conversations', label: 'Диалоги', icon: MessagesSquare },
  { id: 'experiments', label: 'A/B тесты', icon: FlaskConical },
  { id: 'status', label: 'Нагрузка', icon: Gauge },
]
const sections = computed(() => navigation.find(item => item.id === view.value) ?? navigation[0]!)
const ranges = [['24h', '24 часа'], ['7d', '7 дней'], ['30d', '30 дней']]
const channels = [['all', 'Все каналы'], ['chat', 'Чат'], ['voice', 'Звонки']]
const outcomeStats = [
  { key: 'success', label: 'Заявка или визит' },
  { key: 'failure', label: 'Техническая ошибка' },
  { key: 'handoff', label: 'Запись для оператора' },
  { key: 'unknown', label: 'Нет подтверждённого результата' },
] as const
const num = (n: number) => new Intl.NumberFormat('ru-RU').format(n)
const pct = (n: number) => new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 1 }).format(n)
const hasNetwork = computed(() => Boolean(data.value && (data.value.network.outages.length || data.value.network.signals.some(signal => !signal.stale) || data.value.network.notifications.length)))
const demand = [{ key: 'leads', label: 'Заявки на подключение' }, { key: 'incidents', label: 'Инциденты' }, { key: 'visits', label: 'Забронированные визиты' }] as const

async function refresh(force = false) {
  if (!authenticated.value || (loading.value && !force)) return
  activeRequest?.abort()
  const request = new AbortController()
  activeRequest = request
  loading.value = true
  if (view.value === 'incidents') deskRevision.value++
  try {
    const next = await $fetch<Insights>(`${base}api/insights`, { query: { range: range.value, channel: view.value === 'overview' ? channel.value : 'all' }, signal: request.signal, timeout: 4500, retry: 0 })
    if (activeRequest === request) {
      data.value = next; demoMode.value = next.demo; loadError.value = false
      clearTimeout(timeRefresh)
      if (next.refreshAfterMs !== null) {
        timeRefresh = setTimeout(refreshFromUpdate, Math.min(2_147_483_647, Math.max(250, next.refreshAfterMs)))
      }
    }
  } catch (error: any) {
    if (request.signal.aborted) return
    if (error?.statusCode === 401) expire()
    else loadError.value = true
  } finally {
    if (activeRequest === request) {
      loading.value = false
      if (refreshPending) { refreshPending = false; refreshFromUpdate() }
    }
  }
}

function refreshFromUpdate() {
  if (['conversations', 'requests'].includes(view.value)) return
  if (loading.value) refreshPending = true
  else void refresh()
}

function stopUpdates() {
  connectionGeneration++
  clearTimeout(reconnect)
  clearTimeout(watchdog)
  clearTimeout(timeRefresh)
  const current = socket
  socket = undefined
  current?.close()
  refreshPending = false
  reconnectDelay = 1000
}

function connectUpdates() {
  if (!authenticated.value || socket) return
  const url = new URL(`${base}api/updates`, window.location.href)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  const current = new WebSocket(url)
  let ready = false
  socket = current
  const keepAlive = () => {
    clearTimeout(watchdog)
    watchdog = setTimeout(() => current.close(), 50_000)
  }
  keepAlive()
  current.onmessage = ({ data: signal }) => {
    if (socket !== current) return
    keepAlive()
    if (signal === 'ready') { ready = true; reconnectDelay = 1000 }
    if (signal === 'ready' || signal === 'insights-changed') refreshFromUpdate()
    if (signal === 'ready' || signal === 'conversations-changed') archiveRevision.value++
  }
  current.onclose = ({ code }) => {
    if (socket !== current) return
    socket = undefined
    clearTimeout(watchdog)
    if (code === 1008) return expire()
    const delay = reconnectDelay
    reconnectDelay = Math.min(30_000, delay * 2)
    const generation = connectionGeneration
    reconnect = setTimeout(async () => {
      if (!ready) {
        try {
          const session = await $fetch<{ authenticated: boolean }>(`${base}api/session`, { timeout: 4500, retry: 0 })
          if (generation === connectionGeneration && !session.authenticated) return expire()
        } catch { /* Keep backoff when the server is unreachable. */ }
      }
      if (generation === connectionGeneration) connectUpdates()
    }, delay)
  }
}

async function login() {
  submitting.value = true
  loginError.value = ''
  try {
    const result = await $fetch<{ conversations: boolean }>(`${base}api/login`, { method: 'POST', body: { password: password.value } })
    password.value = ''
    authenticated.value = true
    conversationsEnabled.value = result.conversations
    connectUpdates()
    await refresh()
  } catch (error: any) {
    loginError.value = error?.statusCode === 429 ? 'Слишком много попыток. Повторите через минуту.' : error?.statusCode === 503 ? 'Вход не настроен. Обратитесь к администратору.' : 'Не удалось войти. Проверьте пароль.'
  } finally { submitting.value = false }
}

async function logout() {
  try {
    await $fetch(`${base}api/logout`, { method: 'POST' })
    expire()
  } catch { loadError.value = true }
}

function expire() {
  stopUpdates()
  activeRequest?.abort(); loading.value = false; data.value = null; authenticated.value = false
  conversationsEnabled.value = false; view.value = 'overview'; demoMode.value = false
}

watch([range, channel, view], () => { if (!['conversations', 'requests'].includes(view.value)) { data.value = null; void refresh(true) } })
onMounted(async () => {
  try {
    const session = await $fetch<{ authenticated: boolean, conversations: boolean }>(`${base}api/session`, { timeout: 4500 })
    authenticated.value = session.authenticated; conversationsEnabled.value = session.conversations
  }
  catch { authenticated.value = false }
  if (authenticated.value) connectUpdates()
  await refresh()
})
onUnmounted(() => { stopUpdates(); activeRequest?.abort() })
</script>

<template>
  <main v-if="!authenticated" class="login-shell">
    <UiCard class="login-card">
      <h1>SKAI</h1>
      <form v-if="authenticated === false" @submit.prevent="login">
        <label for="password">Пароль</label>
        <input id="password" v-model="password" type="password" autocomplete="current-password" required maxlength="256" />
        <p v-if="loginError" role="alert" class="error-text">{{ loginError }}</p>
        <UiButton variant="primary" type="submit" :disabled="submitting">Войти</UiButton>
      </form><p v-else class="muted" role="status">Проверка сессии…</p>
    </UiCard>
  </main>
  <div v-else class="shell">
    <aside class="sidebar">
      <div class="brand">SKAI</div>
      <nav aria-label="Разделы аналитики">
        <button v-for="item in navigation" :key="item.id" :class="['nav-item', { selected: view === item.id }]" :aria-current="view === item.id ? 'page' : undefined" @click="view = item.id">
          <component :is="item.icon" :size="16" /> {{ item.label }}
        </button>
      </nav>
      <UiButton variant="ghost" class="logout" @click="logout"><LogOut :size="16" /> Выйти</UiButton>
    </aside>
    <main class="content">
      <header class="page-title">
        <div class="title-row"><h1>{{ sections.label }}</h1><span v-if="demoMode" class="tag">{{ view === 'incidents' ? 'Сетевые сигналы: демо-данные' : 'Демо-данные' }}</span></div>
        <div v-if="!['conversations', 'requests'].includes(view)" class="filters">
          <select v-model="range" aria-label="Период"><option v-for="option in ranges" :key="option[0]" :value="option[0]">{{ option[1] }}</option></select>
          <select v-if="view === 'overview'" v-model="channel" aria-label="Канал"><option v-for="option in channels" :key="option[0]" :value="option[0]">{{ option[1] }}</option></select>
          <UiButton aria-label="Обновить" :disabled="loading" @click="refresh()"><RefreshCw :size="15" /></UiButton>
        </div>
      </header>
      <RequestPanel v-if="view === 'requests'" @expired="expire" />
      <template v-else-if="view === 'incidents'">
        <IncidentPanel :revision="deskRevision" @expired="expire" @published="refresh(true)" />
        <NetworkPanel v-if="data" full signals-only :network="data.network" :signal-state="data.sources.signals" />
        <p v-if="loadError" class="notice">Данные о сетевых сигналах недоступны.</p>
      </template>
      <template v-else-if="view === 'conversations'">
        <ConversationPanel v-if="conversationsEnabled" :revision="archiveRevision" @expired="expire" />
        <UiCard v-else class="panel muted">Архив недоступен. Обратитесь к администратору стенда.</UiCard>
      </template>
      <template v-else-if="view === 'experiments'">
        <ExperimentsPanel />
      </template>
      <template v-else-if="view === 'status'">
        <StatusPanel />
      </template>
      <template v-else>
        <p v-if="loadError" class="notice" role="alert">{{ data ? 'Не удалось обновить данные' : 'Данные недоступны' }}</p>
        <p v-if="!data && !loadError" class="muted" role="status">Загрузка…</p>
        <template v-if="data">
          <p v-if="data.sources.events === 'partial'" class="muted">Неполные данные за период</p>
          <template v-if="view === 'overview'">
            <div class="split-grid">
              <UiCard class="panel outcome-summary">
                <h2>Доля успешных диалогов</h2>
                <strong class="metric">{{ data.outcomes.rate === null ? '—' : pct(data.outcomes.rate) }}</strong>
                <p class="muted">{{ data.outcomes.decided ? `${num(data.outcomes.success)} из ${num(data.outcomes.decided)} (заявка, визит или техническая ошибка)` : 'Нет заявок, визитов или технических ошибок' }}</p>
              </UiCard>
              <UiCard class="panel">
                <div class="panel-head"><h2>Результаты диалогов</h2><span class="tag">{{ num(data.outcomes.total) }}</span></div>
                <dl><div v-for="item in outcomeStats" :key="item.key" class="list-row"><dt>{{ item.label }}</dt><dd>{{ data.outcomes.total ? num(data.outcomes[item.key]) : '—' }}</dd></div></dl>
              </UiCard>
            </div>
            <UiCard class="panel">
              <div class="panel-head"><h2>Диалоги за последний час</h2><div class="legend"><span><i /> Чат</span><span><i /> Звонки</span></div></div>
              <p v-if="data.sources.events === 'missing'" class="muted">Данные о диалогах недоступны.</p>
              <ActivityChart v-else :rows="data.dialogueActivity" />
            </UiCard>
            <NetworkPanel v-if="data.network.demoAlert || hasNetwork" :network="data.network" :outage-state="data.sources.outages" :signal-state="data.sources.signals" />
          </template>
          <template v-if="view === 'demand'">
            <div class="stats-grid"><UiCard v-for="item in demand" :key="item.key" class="panel"><h2>{{ item.label }}</h2><strong class="metric">{{ data.sources.events === 'missing' ? '—' : num(data.counts[item.key]) }}</strong></UiCard></div>
            <div class="split-grid">
              <UiCard class="panel"><div class="panel-head"><h2>Тарифы по заявкам</h2></div><RankingList :items="data.tariffs" /></UiCard>
              <UiCard class="panel"><div class="panel-head"><h2>Окна визитов</h2></div><RankingList :items="data.bookings" /></UiCard>
              <UiCard class="panel"><div class="panel-head"><h2>Заявки и инциденты по домам</h2></div><RankingList :items="data.buildings" building /></UiCard>
            </div>
          </template>
        </template>
      </template>
    </main>
  </div>
</template>
