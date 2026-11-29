<script setup lang="ts">
import type { IncidentAction, IncidentBuilding, IncidentBuildingResults } from '../../server/utils/incident-desk'
type AddressRow = { address_key: string, street?: string, house?: string }
type Desk = {
  buildings: IncidentBuilding[]
  reports: (AddressRow & { id: string, at: string, symptom: string, severity: string, incident_id: string | null })[]
  outages: (AddressRow & { id: string, from: string, until: string | null, active: boolean })[]
}
const props = defineProps<{ revision: number }>()
const emit = defineEmits(['expired', 'published'])
const api = `${useRuntimeConfig().app.baseURL}api/`
const url = `${api}incidents`
const desk = shallowRef<Desk | null>(null)
const building = ref(''), saving = ref(false), message = ref(''), loadError = ref(false)
const street = ref(''), house = ref(''), searching = ref(false), searchError = ref('')
const results = shallowRef<IncidentBuildingResults | null>(null)
let searchRequest: AbortController | undefined
onUnmounted(() => searchRequest?.abort())
const symptoms: Record<string, string> = { offline: 'Нет интернета', intermittent: 'Обрывы связи', slow: 'Низкая скорость', other: 'Другая неполадка' }
const priorities: Record<string, string> = { low: 'Низкий', medium: 'Обычный', high: 'Высокий' }
const format = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'short' })
const date = (iso: string) => format.format(new Date(iso))
function address(row: AddressRow) {
  return row.street && row.house ? `${row.street}, ${row.house}` : row.address_key.replace('|', ', ')
}
const choices = computed(() => results.value?.buildings ?? desk.value?.buildings ?? [])
const selected = computed(() => choices.value.find(row => row.address_key === building.value))
function resetSearch() {
  searchRequest?.abort()
  searching.value = false; results.value = null; building.value = ''; searchError.value = ''
}
async function search() {
  resetSearch()
  const controller = new AbortController()
  searchRequest = controller; searching.value = true
  try {
    const next = await $fetch<IncidentBuildingResults>(`${api}incident-buildings`, { query: { street: street.value, house: house.value }, signal: controller.signal, retry: 0 })
    if (!controller.signal.aborted) results.value = next
  } catch (e: any) {
    if (controller.signal.aborted) return
    if (e?.statusCode === 401) emit('expired')
    else searchError.value = e?.statusCode === 400 ? 'Проверьте название улицы и номер дома.' : 'Поиск по реестру недоступен. Попробуйте ещё раз.'
  } finally { if (!controller.signal.aborted) searching.value = false }
}
watch(() => props.revision, async (_, __, cleanup) => {
  const controller = new AbortController()
  cleanup(() => controller.abort())
  try {
    const next = await $fetch<Desk>(url, { signal: controller.signal, retry: 0 })
    if (!controller.signal.aborted) { desk.value = next; loadError.value = false }
  } catch (e: any) {
    if (controller.signal.aborted) return
    if (e?.statusCode === 401) emit('expired')
    else loadError.value = true
  }
}, { immediate: true })
async function apply(body: IncidentAction, row: AddressRow) {
  saving.value = true; message.value = ''
  try {
    await $fetch(url, { method: 'POST', body, retry: 0 })
    message.value = `${body.action === 'finish' ? 'Авария завершена' : body.action === 'promote' ? 'Сообщение связано с аварией' : 'Авария подтверждена'}: ${address(row)}.`
    emit('published')
  } catch (e: any) {
    if (e?.statusCode === 401) emit('expired')
    else if ([404, 409].includes(e?.statusCode)) { message.value = 'Действие недоступно. Проверьте обновлённый список аварий.'; emit('published') }
    else message.value = 'Не получено подтверждение. Обновите список аварий.'
  } finally { saving.value = false }
}
</script>

<template>
  <p v-if="loadError" class="notice" role="alert">Не удалось обновить реестр инцидентов.</p>
  <p v-else-if="!desk" class="muted" role="status">Загрузка инцидентов…</p>
  <template v-if="desk">
    <UiCard class="panel">
      <h2>Подтвердить аварию</h2>
      <p class="muted">Агент сразу сообщит об аварии по этому дому, в том числе в деморежиме. Отметьте её завершённой после восстановления связи.</p>
      <form class="incident-form" @submit.prevent="search">
        <div><label for="incident-street">Улица</label><input id="incident-street" v-model.trim="street" maxlength="160" required :disabled="saving" @input="resetSearch" /></div>
        <div><label for="incident-house">Номер дома</label><input id="incident-house" v-model.trim="house" maxlength="20" required :disabled="saving" @input="resetSearch" /></div>
        <UiButton type="submit" :disabled="saving || searching">Найти дом</UiButton>
        <UiButton v-if="results" type="button" :disabled="saving" @click="resetSearch">Показать демо-адреса</UiButton>
      </form>
      <p v-if="searching" role="status" class="muted">Поиск в реестре…</p>
      <p v-else-if="searchError" role="alert" class="notice">{{ searchError }}</p>
      <p v-else-if="results && !choices.length" role="status" class="muted">Дом не найден. Проверьте номер или уточните название улицы.</p>
      <p v-else-if="results?.truncated" role="status" class="muted">Показаны не все совпадения. Уточните название улицы.</p>
      <form v-if="choices.length && !searching" class="incident-form" @submit.prevent="selected && apply({ action: 'create', address_key: selected.address_key }, selected)">
        <div><label for="incident-building">{{ results ? 'Найденные дома' : 'Демо-адреса' }}</label><select id="incident-building" v-model="building" :disabled="saving" required><option disabled value="">Выберите дом</option><option v-for="b in choices" :key="b.address_key" :value="b.address_key">{{ address(b) }}{{ b.district ? ` · ${b.district}` : '' }}</option></select></div>
        <UiButton type="submit" variant="primary" :disabled="saving || !selected">Опубликовать аварию</UiButton>
      </form>
      <p v-if="message" role="status">{{ message }}</p>
    </UiCard>
    <UiCard class="panel">
      <h2>Подтверждённые аварии</h2>
      <p v-if="!desk.outages.length" class="muted">Подтверждённых аварий нет.</p>
      <div v-for="o in desk.outages" :key="o.id" class="list-row">
        <span class="row-main">{{ address(o) }}<small>{{ date(o.from) }} МСК · {{ o.until ? `${o.active ? 'До' : 'Окончание:'} ${date(o.until)} МСК` : 'Окончание не указано' }}</small></span>
        <span class="tag">{{ o.active ? 'Активна' : Date.parse(o.from) > Date.now() ? 'Запланирована' : 'Завершена' }}</span>
        <UiButton v-if="o.active" :disabled="saving" @click="apply({ action: 'finish', id: o.id }, o)">Завершить аварию</UiButton>
      </div>
    </UiCard>
    <UiCard class="panel">
      <h2>Сообщения от агента</h2>
      <p class="muted">Последние 100 сообщений абонентов. Для подтверждения аварии нужна проверка сотрудника.</p>
      <p v-if="!desk.reports.length" class="muted">Сообщений пока нет.</p>
      <div v-for="r in desk.reports" :key="r.id" class="list-row">
        <span class="row-main">{{ address(r) }} · {{ symptoms[r.symptom] }}<small>{{ date(r.at) }} МСК · Приоритет: {{ priorities[r.severity] }}</small></span>
        <span v-if="r.incident_id" class="tag">Связано с аварией</span>
        <UiButton v-else :disabled="saving" @click="apply({ action: 'promote', report_id: r.id }, r)">Подтвердить по сообщению</UiButton>
      </div>
    </UiCard>
  </template>
</template>

<style scoped>
.incident-form { display: flex; flex-wrap: wrap; gap: 1rem; align-items: end; }
.incident-form > div { display: grid; gap: .3rem; max-width: 100%; }
</style>
