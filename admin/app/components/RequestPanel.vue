<script setup lang="ts">
const emit = defineEmits<{ expired: [] }>()
const base = useRuntimeConfig().app.baseURL
type Row = { id: string; kind: string; client_name: string; phone: string; street: string; house: string; apartment: string; updated_at: string; tariff_id: string | null; reason: string | null; window_id: string | null; window_end: string | null }
const result = shallowRef<{ rows: Row[]; hasNext: boolean } | null>(null)
const page = ref(1), loading = ref(false), failed = ref(false)
async function load(next = page.value) {
  if (loading.value) return
  loading.value = true; failed.value = false
  try {
    result.value = await $fetch(`${base}api/requests`, { query: { page: next }, retry: 0, timeout: 5000 })
    page.value = next
  } catch (error: any) {
    result.value = null
    if (error?.statusCode === 401) emit('expired')
    else failed.value = true
  } finally { loading.value = false }
}
onMounted(() => load())
const updated = (at: string) => new Date(at).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' })
</script>

<template>
  <UiCard class="panel">
    <div class="panel-head"><h2>Заявки на подключение и визиты мастера</h2><UiButton :disabled="loading" @click="load()">Обновить</UiButton></div>
    <p v-if="failed" class="notice" role="alert">Не удалось загрузить реестр заявок.</p>
    <p v-else-if="loading" class="muted" role="status">Загрузка…</p>
    <p v-else-if="!result?.rows.length" class="muted">Заявок пока нет.</p>
    <div v-if="result?.rows.length" class="table-wrap"><table>
      <thead><tr><th>Тип и номер</th><th>Клиент</th><th>Адрес</th><th>Тариф или визит (МСК)</th><th>Обновлено (МСК)</th></tr></thead>
      <tbody><tr v-for="r in result.rows" :key="r.id">
        <td>{{ r.kind === 'lead' ? 'Подключение' : 'Визит' }}<br><small>{{ r.id }}</small></td>
        <td>{{ r.client_name }}<br>{{ r.phone }}</td><td>{{ r.street }}, д. {{ r.house }}, кв. {{ r.apartment }}</td>
        <td><template v-if="r.window_id">{{ r.window_id.replace('T', ' ') }}–{{ r.window_end }}<br>{{ r.reason }}</template><template v-else>{{ r.tariff_id }}</template></td>
        <td>{{ updated(r.updated_at) }}</td>
      </tr></tbody>
    </table></div>
    <div v-if="page > 1 || result?.hasNext" class="archive-pages"><UiButton :disabled="loading || page <= 1" @click="load(page - 1)">Назад</UiButton>{{ page }}<UiButton :disabled="loading || !result?.hasNext" @click="load(page + 1)">Далее</UiButton></div>
  </UiCard>
</template>
