<script setup lang="ts">
import type { IncidentAction } from '../../server/utils/incident-desk'
type Desk = {
  buildings: { address_key: string, street: string, house: string }[]
  reports: { id: string, at: string, address_key: string, symptom: string, severity: string, incident_id: string | null }[]
  outages: { id: string, address_key: string, from: string, until: string | null, active: boolean }[]
}
const props = defineProps<{ revision: number }>()
const emit = defineEmits(['expired', 'published'])
const url = `${useRuntimeConfig().app.baseURL}api/incidents`
const desk = shallowRef<Desk | null>(null)
const building = ref(''), saving = ref(false), message = ref(''), loadError = ref(false)
const symptoms: Record<string, string> = { offline: 'Нет интернета', intermittent: 'Обрывы связи', slow: 'Низкая скорость', other: 'Другая неполадка' }
const priorities: Record<string, string> = { low: 'Низкий', medium: 'Обычный', high: 'Высокий' }
const format = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'short' })
const date = (iso: string) => format.format(new Date(iso))
function address(key: string) {
  const b = desk.value?.buildings.find(row => row.address_key === key)
  return b ? `${b.street}, ${b.house}` : key.replace('|', ', ')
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
async function apply(body: IncidentAction, addressKey: string) {
  saving.value = true; message.value = ''
  try {
    await $fetch(url, { method: 'POST', body, retry: 0 })
    message.value = `${body.action === 'finish' ? 'Авария завершена' : body.action === 'promote' ? 'Сообщение связано с аварией' : 'Авария подтверждена'}: ${address(addressKey)}.`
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
      <form class="incident-form" @submit.prevent="apply({ action: 'create', address_key: building }, building)">
        <div><label for="incident-building">Дом</label><select id="incident-building" v-model="building" :disabled="saving" required><option disabled value="">Выберите дом</option><option v-for="b in desk.buildings" :key="b.address_key" :value="b.address_key">{{ b.street }}, {{ b.house }}</option></select></div>
        <UiButton type="submit" variant="primary" :disabled="saving">Опубликовать аварию</UiButton>
      </form>
      <p v-if="message" role="status">{{ message }}</p>
    </UiCard>
    <UiCard class="panel">
      <h2>Подтверждённые аварии</h2>
      <p v-if="!desk.outages.length" class="muted">Подтверждённых аварий нет.</p>
      <div v-for="o in desk.outages" :key="o.id" class="list-row">
        <span class="row-main">{{ address(o.address_key) }}<small>{{ date(o.from) }} МСК · {{ o.until ? `${o.active ? 'До' : 'Окончание:'} ${date(o.until)} МСК` : 'Окончание не указано' }}</small></span>
        <span class="tag">{{ o.active ? 'Активна' : Date.parse(o.from) > Date.now() ? 'Запланирована' : 'Завершена' }}</span>
        <UiButton v-if="o.active" :disabled="saving" @click="apply({ action: 'finish', id: o.id }, o.address_key)">Завершить аварию</UiButton>
      </div>
    </UiCard>
    <UiCard class="panel">
      <h2>Сообщения от агента</h2>
      <p class="muted">Последние 100 сообщений абонентов. Для подтверждения аварии нужна проверка сотрудника.</p>
      <p v-if="!desk.reports.length" class="muted">Сообщений пока нет.</p>
      <div v-for="r in desk.reports" :key="r.id" class="list-row">
        <span class="row-main">{{ address(r.address_key) }} · {{ symptoms[r.symptom] }}<small>{{ date(r.at) }} МСК · Приоритет: {{ priorities[r.severity] }}</small></span>
        <span v-if="r.incident_id" class="tag">Связано с аварией</span>
        <UiButton v-else :disabled="saving" @click="apply({ action: 'promote', report_id: r.id }, r.address_key)">Подтвердить по сообщению</UiButton>
      </div>
    </UiCard>
  </template>
</template>

<style scoped>
.incident-form { display: flex; flex-wrap: wrap; gap: 1rem; align-items: end; }
.incident-form > div { display: grid; gap: .3rem; max-width: 100%; }
</style>
