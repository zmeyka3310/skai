<script setup lang="ts">
import { CalendarCheck, CalendarDays, ChevronLeft, ChevronRight, ClipboardPlus, CreditCard, MapPin, RefreshCw, Router, Tags, TriangleAlert } from 'lucide-vue-next'

type Thread = { id: string, channel: 'chat' | 'voice', updatedAt: string }
const toolViews = {
  skai_lookup_address: { label: 'Проверка адреса', icon: MapPin },
  skai_list_tariffs: { label: 'Подбор тарифов', icon: Tags },
  skai_router: { label: 'Проверка роутера', icon: Router },
  skai_create_lead: { label: 'Заявка на подключение', icon: ClipboardPlus },
  skai_create_incident: { label: 'Регистрация инцидента', icon: TriangleAlert },
  skai_visit_windows: { label: 'Поиск времени визита', icon: CalendarDays },
  skai_book_visit: { label: 'Бронирование визита', icon: CalendarCheck },
  skai_edit_visit: { label: 'Изменение визита', icon: CalendarCheck },
  skai_billing_links: { label: 'Информация об оплате', icon: CreditCard },
}
type Turn = { at: string, user: string, reply: string, truncated: boolean, tools?: (keyof typeof toolViews)[] }
const base = `${useRuntimeConfig().app.baseURL}api/conversations`
const props = defineProps<{ revision: number }>()
const emit = defineEmits<{ expired: [] }>()
const list = shallowRef<{ threads: Thread[], page: number, hasNext: boolean }>()
const selected = shallowRef<Thread>()
const turns = shallowRef<Turn[]>()
const next = ref<number | null>(null)
const fetching = ref(false)
const reading = ref(false)
const listError = ref(false)
const detailError = ref(false)
let listRequest: AbortController | undefined
let detailRequest: AbortController | undefined
let listPage = 1
let listPending = false
let detailPending = false
const olderLoaded = ref(false)
const newerAvailable = ref(false)
const date = (at: string) => new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(at))
const title = (thread: Thread) => `${thread.channel === 'voice' ? 'Звонок' : 'Чат'} · ${thread.id.split('-')[1]?.slice(0, 10)}`
const chronological = computed(() => [...(turns.value ?? [])].reverse())

async function loadList(page: number) {
  listPage = page
  listRequest?.abort()
  const request = new AbortController()
  listRequest = request; fetching.value = true; listError.value = false
  try {
    const result = await $fetch<NonNullable<typeof list.value>>(base, { query: { page }, signal: request.signal, retry: 0, timeout: 8000 })
    if (listRequest === request) list.value = result
  } catch (error: any) {
    if (request.signal.aborted) return
    if (error?.statusCode === 401) emit('expired')
    else listError.value = true
  } finally {
    if (listRequest === request && !request.signal.aborted) {
      fetching.value = false
      if (listPending) { listPending = false; void loadList(listPage) }
    }
  }
}

async function loadThread(thread: Thread, before?: number, background = false) {
  detailRequest?.abort()
  const request = new AbortController()
  detailRequest = request; reading.value = true; detailError.value = false
  if (!before && !background) {
    selected.value = thread; turns.value = undefined; next.value = null
    olderLoaded.value = false; newerAvailable.value = false
  }
  try {
    const result = await $fetch<{ turns: Turn[], next: number | null }>(`${base}/${thread.id}`, { query: { before }, signal: request.signal, retry: 0, timeout: 8000 })
    if (detailRequest === request) {
      turns.value = before ? [...(turns.value ?? []), ...result.turns] : result.turns
      next.value = result.next
      if (before) olderLoaded.value = true
    }
  } catch (error: any) {
    if (request.signal.aborted) return
    if (error?.statusCode === 401) emit('expired')
    else detailError.value = true
  } finally {
    if (detailRequest === request && !request.signal.aborted) {
      reading.value = false
      if (detailPending) { detailPending = false; refreshThread() }
    }
  }
}

function refreshThread() {
  if (!selected.value) return
  if (reading.value) detailPending = true
  else if (olderLoaded.value) newerAvailable.value = true
  else void loadThread(selected.value, undefined, true)
}

watch(() => props.revision, () => {
  if (fetching.value) listPending = true
  else void loadList(listPage)
  refreshThread()
})

onMounted(() => { void loadList(1) })
onUnmounted(() => { listRequest?.abort(); detailRequest?.abort() })
</script>

<template>
  <p class="muted">Диалоги могут содержать персональные данные.</p>
  <div class="archive-grid">
    <UiCard class="panel">
      <div class="panel-head"><h2>Диалоги</h2>
        <UiButton aria-label="Обновить список" class="!h-8 !px-2" :disabled="fetching" @click="loadList(list?.page ?? 1)"><RefreshCw :size="14" /></UiButton></div>
      <p v-if="listError" class="error-text" role="alert">Не удалось загрузить список.</p>
      <p v-else-if="!list" class="empty" role="status">Загружаем диалоги…</p>
      <p v-else-if="!list.threads.length" class="empty">На этой странице нет диалогов.</p>
      <button v-for="thread in list?.threads ?? []" :key="thread.id" type="button" :class="['archive-thread', { selected: thread.id === selected?.id }]" :aria-pressed="thread.id === selected?.id" @click="loadThread(thread)">
        <b>{{ title(thread) }}</b><small>{{ date(thread.updatedAt) }} МСК</small>
      </button>
      <div v-if="list" class="archive-pages"><UiButton aria-label="Предыдущая страница" :disabled="fetching || list.page === 1" @click="loadList(list.page - 1)"><ChevronLeft :size="15" /></UiButton><span>{{ list.page }}</span><UiButton aria-label="Следующая страница" :disabled="fetching || !list.hasNext" @click="loadList(list.page + 1)"><ChevronRight :size="15" /></UiButton></div>
    </UiCard>
    <UiCard class="panel transcript">
      <div class="panel-head"><h2>{{ selected ? title(selected) : 'Сообщения' }}</h2>
        <UiButton v-if="selected" aria-label="Обновить диалог" class="!h-8 !px-2" :disabled="reading" @click="loadThread(selected)"><RefreshCw :size="14" /></UiButton></div>
      <p v-if="detailError" role="alert" class="error-text">Не удалось загрузить сообщения.</p>
      <p v-else-if="reading && !turns" role="status" class="empty">Загружаем сообщения…</p>
      <p v-else-if="selected && !turns?.length" class="empty">Нет сохранённых сообщений.</p>
      <UiButton v-if="selected && newerAvailable" :disabled="reading" @click="loadThread(selected)">Проверить новые сообщения</UiButton>
      <UiButton v-if="selected && next" :disabled="reading" @click="loadThread(selected, next)">Более ранние сообщения</UiButton>
      <article v-for="(turn, i) in chronological" :key="`${turn.at}-${i}`" class="transcript-turn">
        <time class="mono" :datetime="turn.at">{{ date(turn.at) }} МСК</time>
        <div v-if="turn.user" class="transcript-message"><span class="eyebrow">КЛИЕНТ</span><p>{{ turn.user }}</p></div>
        <ul v-if="turn.tools?.length" aria-label="Вызовы инструментов" class="my-2 flex list-none flex-wrap gap-2 p-0">
          <li v-for="(tool, index) in turn.tools" :key="index" class="tag inline-flex items-center gap-1.5" :title="tool">
            <component :is="toolViews[tool].icon" :size="14" aria-hidden="true" />{{ toolViews[tool].label }}
          </li>
        </ul>
        <div v-if="turn.reply" class="transcript-message reply"><span class="eyebrow">СКАЙ</span><p>{{ turn.reply }}</p></div>
        <small v-if="turn.truncated">Длинное сообщение сокращено при записи.</small>
      </article>
    </UiCard>
  </div>
</template>
