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
const selected = shallowRef<IncidentBuilding | null>(null)
const saving = ref(false), message = ref(''), loadError = ref(false)
const street = ref(''), house = ref(''), searching = ref(false), searchError = ref('')
const results = shallowRef<IncidentBuildingResults | null>(null)
const symptoms: Record<string, string> = { offline: 'Нет интернета', intermittent: 'Обрывы связи', slow: 'Низкая скорость', other: 'Другая неполадка' }
const priorities: Record<string, string> = { low: 'Низкий', medium: 'Обычный', high: 'Высокий' }
const format = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'short' })
const date = (iso: string) => format.format(new Date(iso))
function address(row: AddressRow) {
  return row.street && row.house ? `${row.street}, ${row.house}` : row.address_key.replace('|', ', ')
}
const quickPicks = computed(() => !street.value && !house.value)
const choices = computed(() => quickPicks.value ? desk.value?.buildings ?? [] : results.value?.buildings ?? [])
watch([street, house], ([streetQuery, houseQuery], _, cleanup) => {
  selected.value = null; results.value = null; searchError.value = ''; searching.value = false
  if (streetQuery.length < 2) return
  const controller = new AbortController()
  searching.value = true
  const debounce = setTimeout(async () => {
    try {
      const query = houseQuery ? { street: streetQuery, house: houseQuery } : { street: streetQuery }
      const next = await $fetch<IncidentBuildingResults>(`${api}incident-buildings`, { query, signal: controller.signal, retry: 0 })
      if (!controller.signal.aborted) results.value = next
    } catch (e: any) {
      if (controller.signal.aborted) return
      if (e?.statusCode === 401) emit('expired')
      else searchError.value = e?.statusCode === 400 ? 'Проверьте название улицы и номер дома.' : 'Поиск по реестру недоступен. Попробуйте ещё раз.'
    } finally { if (!controller.signal.aborted) searching.value = false }
  }, 250)
  cleanup(() => { clearTimeout(debounce); controller.abort() })
}, { flush: 'sync' })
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
      <div class="incident-form">
        <div><label for="incident-street">Улица</label><input id="incident-street" v-model.trim="street" maxlength="160" autocomplete="off" aria-describedby="incident-search-hint" :disabled="saving" /></div>
        <div><label for="incident-house">Номер дома</label><input id="incident-house" v-model.trim="house" maxlength="20" autocomplete="off" :disabled="saving" /></div>
      </div>
      <p id="incident-search-hint" class="muted">Введите минимум два символа названия улицы. Номер дома уточняет поиск.</p>
      <p v-if="searching" role="status" class="muted">Поиск в реестре…</p>
      <p v-else-if="searchError" role="alert" class="notice">{{ searchError }}</p>
      <p v-else-if="results && !choices.length" role="status" class="muted">Дом не найден. Проверьте номер или уточните название улицы.</p>
      <p v-else-if="results?.truncated" role="status" class="muted">Показаны не все совпадения. Уточните улицу или введите номер дома.</p>
      <p v-else-if="results" role="status" class="muted">Найдено домов: {{ choices.length }}</p>
      <ul v-if="choices.length" class="incident-choices" :aria-label="quickPicks ? 'Демо-адреса' : 'Найденные дома'">
        <li v-for="b in choices" :key="b.address_key"><UiButton type="button" :variant="selected?.address_key === b.address_key ? 'primary' : 'outline'" :aria-pressed="selected?.address_key === b.address_key" :disabled="saving" @click="selected = b">{{ address(b) }}{{ b.district ? ` · ${b.district}` : '' }}</UiButton></li>
      </ul>
      <UiButton type="button" variant="primary" :disabled="saving || !selected" @click="selected && apply({ action: 'create', address_key: selected.address_key }, selected)">Опубликовать аварию</UiButton>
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
.incident-choices { display: flex; flex-wrap: wrap; gap: .4rem; list-style: none; padding: 0; margin: .5rem 0; }
</style>
