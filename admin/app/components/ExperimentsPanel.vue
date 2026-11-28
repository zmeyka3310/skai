<script setup lang="ts">
const loading = ref(true)
const error = ref('')
const variants = ref<Record<string, { count: number; meanScore: number | null; verdicts: Record<string, number> }>>({})
const weights = reactive({ positive: 1, negative: -1, unfinished: -0.1 })
const saved = ref(false)

async function load() {
  loading.value = true
  error.value = ''
  try {
    const data = await $fetch<{ interactions?: any; config?: any; error?: string }>('/api/experiments')
    if (data.error) error.value = data.error
    variants.value = data.interactions?.byVariant ?? {}
    const w = data.config?.scoring?.weights ?? {}
    weights.positive = w.positive ?? 1
    weights.negative = w.negative ?? -1
    weights.unfinished = w.unfinished ?? -0.1
  } catch (e: any) {
    error.value = String(e?.message ?? e)
  } finally {
    loading.value = false
  }
}

async function save() {
  saved.value = false
  await $fetch('/api/experiments', { method: 'PUT', body: { scoring: { weights: { ...weights } } } })
  saved.value = true
  await load()
}

const total = computed(() => Object.values(variants.value).reduce((sum, v) => sum + v.count, 0))
const rows = computed(() => Object.entries(variants.value).map(([name, v]) => ({
  name,
  count: v.count,
  mean: v.meanScore === null ? '—' : v.meanScore.toFixed(3),
  positive: v.verdicts?.positive ?? 0,
  negative: v.verdicts?.negative ?? 0,
  unfinished: v.verdicts?.unfinished ?? 0,
})))

onMounted(load)
</script>

<template>
  <div class="experiments">
    <p v-if="error" class="notice" role="alert">DSH недоступен: {{ error }}</p>
    <p v-if="loading" class="muted" role="status">Загрузка…</p>
    <template v-else>
      <UiCard class="panel">
        <div class="panel-head"><h2>Оценка интеракций</h2><span class="tag">{{ total }}</span></div>
        <p class="muted">Каждый закрытый диалог классифицируется как позитивный, негативный или незавершённый; желательность считается по весам ниже.</p>
        <table class="table">
          <thead><tr><th>Вариант</th><th>Диалогов</th><th>Средний score</th><th>Позитив</th><th>Негатив</th><th>Не завершён</th></tr></thead>
          <tbody>
            <tr v-for="row in rows" :key="row.name">
              <td><strong>{{ row.name }}</strong></td>
              <td>{{ row.count }}</td>
              <td>{{ row.mean }}</td>
              <td>{{ row.positive }}</td>
              <td>{{ row.negative }}</td>
              <td>{{ row.unfinished }}</td>
            </tr>
            <tr v-if="!rows.length"><td colspan="6" class="muted">Пока нет оценённых диалогов</td></tr>
          </tbody>
        </table>
      </UiCard>
      <UiCard class="panel">
        <div class="panel-head"><h2>Веса желательности</h2></div>
        <div class="weights">
          <label>Позитив <input v-model.number="weights.positive" type="number" step="0.1" /></label>
          <label>Негатив <input v-model.number="weights.negative" type="number" step="0.1" /></label>
          <label>Не завершён <input v-model.number="weights.unfinished" type="number" step="0.1" /></label>
          <UiButton @click="save">Сохранить</UiButton>
        </div>
        <p v-if="saved" class="muted">Сохранено — новые диалоги считаются с новыми весами.</p>
      </UiCard>
    </template>
  </div>
</template>

<style scoped>
.experiments { display: grid; gap: 16px; }
.table { width: 100%; border-collapse: collapse; font-size: 14px; }
.table th, .table td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--border, #232838); }
.weights { display: flex; flex-wrap: wrap; gap: 12px; align-items: end; }
.weights label { display: grid; gap: 6px; font-size: 12px; text-transform: uppercase; letter-spacing: .06em; opacity: .7; }
.weights input { width: 110px; padding: 8px 10px; border-radius: 8px; border: 1px solid var(--border, #232838); background: transparent; color: inherit; }
</style>
