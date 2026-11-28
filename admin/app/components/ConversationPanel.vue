<script setup lang="ts">
import { ChevronLeft, ChevronRight, LockKeyhole, MessagesSquare, RefreshCw } from 'lucide-vue-next'

type Thread = { id: string, channel: 'chat' | 'voice', updatedAt: string }
type Turn = { at: string, user: string, reply: string, truncated: boolean }
const base = `${useRuntimeConfig().app.baseURL}api/conversations`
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
const date = (at: string) => new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(at))
const title = (thread: Thread) => `${thread.channel === 'voice' ? 'Звонок' : 'Чат'} · ${thread.id.split('-')[1]?.slice(0, 10)}`

async function loadList(page: number) {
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
  } finally { if (listRequest === request) fetching.value = false }
}

async function loadThread(thread: Thread, before?: number) {
  detailRequest?.abort()
  const request = new AbortController()
  detailRequest = request; reading.value = true; detailError.value = false
  if (!before) { selected.value = thread; turns.value = undefined; next.value = null }
  try {
    const result = await $fetch<{ turns: Turn[], next: number | null }>(`${base}/${thread.id}`, { query: { before }, signal: request.signal, retry: 0, timeout: 8000 })
    if (detailRequest === request) { turns.value = [...(turns.value ?? []), ...result.turns]; next.value = result.next }
  } catch (error: any) {
    if (request.signal.aborted) return
    if (error?.statusCode === 401) emit('expired')
    else detailError.value = true
  } finally { if (detailRequest === request) reading.value = false }
}

onMounted(() => { void loadList(1) })
onUnmounted(() => { listRequest?.abort(); detailRequest?.abort() })
</script>

<template>
  <div class="notice warning"><LockKeyhole :size="17" /> Только для сотрудников. Диалоги могут содержать персональные данные и хранятся без автоматического удаления.</div>
  <div class="archive-grid">
    <UiCard class="panel">
      <div class="panel-head"><div><div class="eyebrow"><MessagesSquare :size="14" /> ВНУТРЕННИЙ АРХИВ</div><h2>Диалоги</h2></div>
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
      <div class="panel-head"><div><div class="eyebrow">ТЕКСТ ДИАЛОГА / СНАЧАЛА НОВЫЕ</div><h2>{{ selected ? title(selected) : 'Выберите диалог' }}</h2></div>
        <UiButton v-if="selected" aria-label="Обновить диалог" class="!h-8 !px-2" :disabled="reading" @click="loadThread(selected)"><RefreshCw :size="14" /></UiButton></div>
      <p v-if="detailError" role="alert" class="error-text">Не удалось загрузить сообщения.</p>
      <p v-else-if="reading && !turns" role="status" class="empty">Загружаем сообщения…</p>
      <p v-else-if="selected && !turns?.length" class="empty">Нет сохранённых сообщений.</p>
      <article v-for="(turn, i) in turns ?? []" :key="`${turn.at}-${i}`" class="transcript-turn">
        <time class="mono" :datetime="turn.at">{{ date(turn.at) }} МСК</time>
        <div v-if="turn.user" class="transcript-message"><span class="eyebrow">КЛИЕНТ</span><p>{{ turn.user }}</p></div>
        <div v-if="turn.reply" class="transcript-message reply"><span class="eyebrow">СКАЙ</span><p>{{ turn.reply }}</p></div>
        <small v-if="turn.truncated">Длинное сообщение сокращено при записи.</small>
      </article>
      <UiButton v-if="selected && next" :disabled="reading" @click="loadThread(selected, next)">Показать более ранние сообщения</UiButton>
    </UiCard>
  </div>
</template>
