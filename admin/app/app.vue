<script setup lang="ts">
import { Activity, ArrowRight, AudioLines, ChartNoAxesCombined, CircleAlert, Clock3, Headphones, LayoutGrid, LockKeyhole, LogOut, Radio, RefreshCw, ShoppingBag, Signal, Sparkles, Waypoints, Wrench, CalendarDays, MessagesSquare } from 'lucide-vue-next'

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
const range = ref('24h')
const channel = ref('all')
const view = ref('overview')
let timer: ReturnType<typeof setInterval> | undefined
let activeRequest: AbortController | undefined

const navigation = [
  { id: 'overview', label: 'Обзор', icon: LayoutGrid, title: 'Центр аналитики', description: 'Обращения, спрос и состояние сети — в одном месте.' },
  { id: 'network', label: 'Сеть и аварии', icon: Radio, title: 'Сеть и аварии', description: 'Официальные аварии, ранние сигналы и уведомления SkyNet.' },
  { id: 'demand', label: 'Спрос и визиты', icon: ChartNoAxesCombined, title: 'Спрос и визиты', description: 'Что выбирают клиенты и когда бронируют выезды.' },
  { id: 'quality', label: 'Качество', icon: AudioLines, title: 'Качество сервиса', description: 'Маршрутизация, скорость и результаты отдельных ходов.' },
  { id: 'conversations', label: 'Диалоги', icon: MessagesSquare, title: 'Архив диалогов', description: 'Тексты чатов и звонков, полученные Скаем.' },
]
const visibleNav = computed(() => navigation.filter(item => item.id !== 'conversations' || conversationsEnabled.value))
const sections = computed(() => navigation.find(item => item.id === view.value) ?? navigation[0]!)
const ranges = [['24h', '24 часа'], ['7d', '7 дней'], ['30d', '30 дней']]
const channels = [['all', 'Все каналы'], ['chat', 'Чат'], ['voice', 'Звонки']]
const quickStats = [
  { key: 'turns', label: 'Ходы', icon: Activity, tone: 'mint', description: 'Чат и звонки' },
  { key: 'leads', label: 'Заявки', icon: ShoppingBag, tone: 'purple', description: 'На подключение', unassigned: true },
  { key: 'incidents', label: 'Инциденты', icon: Wrench, tone: 'warning', description: 'Технические обращения', unassigned: true },
  { key: 'escalations', label: 'Эскалации', icon: Headphones, tone: 'blue', description: 'Передано операторам' },
  { key: 'visits', label: 'Визиты', icon: CalendarDays, tone: 'mint', description: 'Окна забронированы', unassigned: true },
] as const
const categories: Record<string, string> = { SALES: 'Подключение', TECH_SUPPORT: 'Поддержка', BILLING: 'Оплата', ABUSE: 'Вне темы', END: 'Завершение', HUMAN: 'Оператор' }
const intents: Record<string, string> = { tariffs: 'Тарифы', address_check: 'Проверка адреса', router: 'Роутер', incident: 'Инцидент', troubleshooting: 'Диагностика', charges: 'Начисления', smalltalk: 'Приветствие', other: 'Другое', status: 'Проверка статуса', payment: 'Платёж', lk_link: 'Личный кабинет', lead: 'Оформление заявки', tariff_change: 'Смена тарифа' }
const kinds: Record<string, string> = { agent: 'Агент', voice_agent: 'Агент', canned: 'Шаблон', end_guard: 'Защита END', rejected: 'Отклонён', end: 'Завершён', voice_end: 'Завершён', voice_greeting: 'Приветствие', handoff: 'Оператор', voice_handoff: 'Оператор', voice_handoff_ask: 'Уточнение' }
const clock = (at: string) => new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(at))
const ms = (n: number | null) => n === null ? '—' : n >= 1000 ? `${(n / 1000).toFixed(2)} с` : `${n} мс`
const num = (n: number) => new Intl.NumberFormat('ru-RU').format(n)
const previousChange = (current: number, previous: number) => {
  if (!previous) return current ? 'Не было ранее' : 'Без изменений'
  const p = Math.round((current - previous) * 100 / previous)
  return p ? `${p > 0 ? '+' : '−'}${Math.abs(p)}% к пред. периоду` : 'Без изменений'
}

async function refresh(force = false) {
  if (!authenticated.value || (loading.value && !force)) return
  activeRequest?.abort()
  const request = new AbortController()
  activeRequest = request
  loading.value = true
  try {
    const next = await $fetch<Insights>(`${base}api/insights`, { query: { range: range.value, channel: channel.value }, signal: request.signal, timeout: 4500, retry: 0 })
    if (activeRequest === request) { data.value = next; demoMode.value = next.demo; loadError.value = false }
  } catch (error: any) {
    if (request.signal.aborted) return
    if (error?.statusCode === 401) expire()
    else loadError.value = true
  } finally {
    if (activeRequest === request) loading.value = false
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
  activeRequest?.abort(); loading.value = false; data.value = null; authenticated.value = false
  conversationsEnabled.value = false; view.value = 'overview'; demoMode.value = false
}

watch([range, channel], () => { data.value = null; void refresh(true) })
onMounted(async () => {
  timer = setInterval(() => { void refresh() }, 5000)
  try {
    const session = await $fetch<{ authenticated: boolean, conversations: boolean }>(`${base}api/session`, { timeout: 4500 })
    authenticated.value = session.authenticated; conversationsEnabled.value = session.conversations
  }
  catch { authenticated.value = false }
  await refresh()
})
onUnmounted(() => { clearInterval(timer); activeRequest?.abort() })
</script>

<template>
  <main v-if="!authenticated" class="login-shell">
    <div class="login-glow" />
    <UiCard class="login-card">
      <div class="brand"><span class="brand-mark"><Waypoints :size="23"/></span><div><strong>SKAI<span>.</span></strong><small>OPERATIONS CONSOLE</small></div></div>
      <p class="eyebrow"><LockKeyhole :size="13" /> ЗАЩИЩЁННЫЙ ВХОД</p>
      <h1>Центр аналитики</h1>
      <p class="muted">Доступ для команды SkyNet. Введите пароль, чтобы открыть панель.</p>
      <form v-if="authenticated === false" @submit.prevent="login">
        <label for="password">Пароль</label>
        <input id="password" v-model="password" type="password" autocomplete="current-password" required maxlength="256" placeholder="Введите пароль" />
        <p v-if="loginError" role="alert" class="error-text">{{ loginError }}</p>
        <UiButton variant="primary" type="submit" :disabled="submitting">Войти <ArrowRight :size="17" /></UiButton>
      </form><p v-else class="muted" role="status">Проверяем сессию…</p>
    </UiCard>
  </main>
  <div v-else class="shell">
    <aside class="sidebar">
      <div class="brand"><span class="brand-mark"><Waypoints :size="23"/></span><div><strong>SKAI<span>.</span></strong><small>OPERATIONS CONSOLE</small></div></div>
      <p class="sidebar-caption">РАБОЧЕЕ ПРОСТРАНСТВО</p>
      <nav aria-label="Разделы аналитики">
        <button v-for="item in visibleNav" :key="item.id" :class="['nav-item', { selected: view === item.id }]" :aria-current="view === item.id ? 'page' : undefined" @click="view = item.id">
          <component :is="item.icon" :size="17" /> {{ item.label }}<span v-if="item.id === 'network' && (data?.network.active || data?.network.demoAlert)" class="nav-indicator" />
        </button>
      </nav>
      <div class="sidebar-bottom"><span class="eyebrow"><Signal :size="13" /> SKYNET · СПБ</span><small>Только чтение</small></div>
    </aside>
    <div class="workspace">
      <header class="topbar"><span><span class="muted">Панель</span><span class="breadcrumb-slash">/</span>{{ sections.label }}</span>
        <div class="top-actions"><span v-if="demoMode" class="tag purple"><Sparkles :size="13" /> ДЕМО-ДАННЫЕ</span><span v-else-if="data" class="tag mint"><i /> DSH</span>
          <UiButton variant="ghost" class="!h-8 !px-2" @click="logout"><LogOut :size="16" /> <span>Выйти</span></UiButton></div>
      </header>
      <main class="content">
        <section class="page-title"><div><div class="eyebrow mint-text"><span class="status-dot active" /> SKAI INSIGHTS</div><h1>{{ sections.title }}</h1><p class="muted">{{ sections.description }}</p></div>
          <div v-if="view !== 'conversations'" class="filters"><label><span class="sr-only">Период</span><select v-model="range"><option v-for="option in ranges" :key="option[0]" :value="option[0]">{{ option[1] }}</option></select></label>
            <label><span class="sr-only">Канал</span><select v-model="channel"><option v-for="option in channels" :key="option[0]" :value="option[0]">{{ option[1] }}</option></select></label>
            <UiButton aria-label="Обновить" :disabled="loading" @click="refresh()"><RefreshCw :size="15" /></UiButton></div>
        </section>
        <ConversationPanel v-if="view === 'conversations' && conversationsEnabled" @expired="expire" />
        <template v-else>
        <div v-if="loadError" class="notice warning" role="alert"><CircleAlert :size="17" /> Не удалось обновить данные. {{ data ? 'Показан последний снимок.' : 'Повторим автоматически.' }}</div>
        <div v-if="!data && !loadError" class="notice" role="status"><RefreshCw :size="16" class="animate-spin" /> Загружаем аналитику…</div>
        <template v-if="data">
          <div v-if="Object.values(data.sources).some(state => state !== 'ok')" class="notice warning"><CircleAlert :size="17" /> Некоторые источники ещё пусты или доступны частично. Сравнения могут быть неполными.</div>
          <div v-if="view === 'overview'" class="stats-grid">
            <UiCard v-for="item in quickStats" :key="item.key" class="stat-card">
              <div class="stat-top"><span>{{ item.label }}</span><span :class="['icon-box', item.tone]"><component :is="item.icon" :size="16" /></span></div>
              <strong>{{ (('unassigned' in item && channel !== 'all') || data.sources.events === 'missing') ? '—' : num(data.counts[item.key]) }}</strong>
              <small v-if="'unassigned' in item && channel !== 'all'">Канал не записывается</small><small v-else>{{ item.description }}</small>
              <span v-if="(!('unassigned' in item) || channel === 'all') && (data.demo || data.sources.events === 'ok')" class="metric-change">{{ previousChange(data.counts[item.key], data.previous[item.key]) }}</span>
            </UiCard>
          </div>
          <NetworkPanel v-if="view === 'overview' || view === 'network'" :network="data.network" :full="view === 'network'" :outage-state="data.sources.outages" :signal-state="data.sources.signals" />
          <UiCard v-if="view === 'overview'" class="panel">
            <div class="panel-head"><div><div class="eyebrow"><Activity :size="14" /> ДИНАМИКА</div><h2>Поток обращений</h2></div><div class="legend"><span><i /> Чат</span><span><i /> Звонки</span></div></div>
            <ActivityChart v-if="data.counts.turns" :rows="data.activity" :range="range" />
            <p v-else class="empty">{{ data.sources.events === 'missing' ? 'Аудит пока недоступен.' : 'Нет ходов за выбранный период.' }}</p>
          </UiCard>
          <div v-if="view === 'demand' || view === 'overview'" class="split-grid">
            <UiCard class="panel"><div class="panel-head"><div><div class="eyebrow"><ShoppingBag :size="14" /> СПРОС / ТАРИФЫ</div><h2>Тарифы по заявкам</h2></div></div><RankingList :items="data.tariffs" /></UiCard>
            <UiCard class="panel"><div class="panel-head"><div><div class="eyebrow"><Waypoints :size="14" /> СПРОС / ГЕОГРАФИЯ</div><h2>Заявки и инциденты по домам</h2></div></div><RankingList :items="data.buildings" building /></UiCard>
          </div>
          <div v-if="view === 'demand'" class="split-grid">
            <UiCard class="panel"><div class="panel-head"><div><div class="eyebrow"><CalendarDays :size="14" /> ВИЗИТЫ</div><h2>Популярные окна</h2></div></div><RankingList :items="data.bookings" /></UiCard>
            <UiCard class="panel"><div class="panel-head"><div><div class="eyebrow"><Headphones :size="14" /> ОПЕРАТОРЫ</div><h2>Эскалации и инциденты</h2></div></div>
              <div class="list-row"><div class="row-main"><b>Передано операторам</b><small>Не отражает размер текущей очереди</small></div><strong>{{ data.sources.events === 'missing' ? '—' : num(data.counts.escalations) }}</strong></div>
              <div class="list-row"><div class="row-main"><b>Приоритетные инциденты</b><small>Высокая серьёзность</small></div><strong>{{ channel !== 'all' || data.sources.events === 'missing' ? '—' : num(data.counts.high) }}</strong></div>
            </UiCard>
          </div>
          <template v-if="view === 'quality'">
            <div class="split-grid">
              <UiCard class="panel"><div class="panel-head"><div><div class="eyebrow"><Clock3 :size="14" /> ПРОИЗВОДИТЕЛЬНОСТЬ</div><h2>Скорость ответа</h2></div></div>
                <div class="table-wrap"><table><thead><tr><th>Этап</th><th>p50</th><th>p95</th><th>Замеры</th></tr></thead><tbody><tr v-for="[key, title] in [['decider', 'Решение'], ['chat', 'Агент · чат'], ['voice', 'Агент · звонок']]" :key="key"><td>{{ title }}</td><td>{{ ms(data.latency[key as keyof typeof data.latency].p50) }}</td><td>{{ ms(data.latency[key as keyof typeof data.latency].p95) }}</td><td>{{ data.latency[key as keyof typeof data.latency].samples }}</td></tr></tbody></table></div>
              </UiCard>
              <UiCard class="panel"><div class="panel-head"><div><div class="eyebrow"><Activity :size="14" /> МАРШРУТИЗАЦИЯ</div><h2>Результаты ходов</h2></div></div><RankingList :items="data.counts.turns ? [{label: 'Агент', value: data.counts.agent}, {label: 'Шаблон', value: data.counts.canned}, {label: 'Ошибки агента', value: data.counts.failures}, {label: 'Деградация', value: data.counts.degraded}, {label: 'Защита END', value: data.counts.endGuard}, {label: 'Отклонено', value: data.counts.rejected}] : []" /></UiCard>
              <UiCard class="panel"><div class="panel-head"><h2>Категории</h2></div><RankingList :items="data.topics" :labels="categories" /></UiCard>
              <UiCard class="panel"><div class="panel-head"><h2>Темы обращений</h2></div><RankingList :items="data.intents" :labels="intents" /></UiCard>
            </div>
            <UiCard class="panel"><div class="panel-head"><div><div class="eyebrow"><Activity :size="14" /> LIVE / БЕЗ ТЕКСТА ДИАЛОГОВ</div><h2>Последние ходы</h2></div></div>
              <div v-if="data.recent.length" class="table-wrap"><table><thead><tr><th>Время (МСК)</th><th>Канал</th><th>Решение</th><th>Тема</th><th>Решение / агент</th><th>Завершение</th></tr></thead>
                <tbody><tr v-for="(row, i) in data.recent" :key="`${row.at}-${i}`"><td class="mono">{{ clock(row.at) }}</td><td>{{ row.channel === 'voice' ? 'Звонок' : row.channel === 'chat' ? 'Чат' : '—' }}</td><td>{{ kinds[row.kind ?? ''] ?? '—' }}</td><td>{{ intents[row.intent ?? ''] ?? categories[row.category ?? ''] ?? '—' }}</td><td>{{ ms(row.deciderMs) }} / {{ ms(row.agentMs) }}</td><td>{{ row.finish ?? '—' }}</td></tr></tbody></table></div><p v-else class="empty">Нет ходов за выбранный период.</p>
            </UiCard>
          </template>
          <footer><span>SKAI / SKYNET OPERATIONS</span><span>Снимок {{ clock(data.generatedAt) }} МСК · Обновление каждые 5 с</span></footer>
        </template>
        </template>
      </main>
    </div>
  </div>
</template>
