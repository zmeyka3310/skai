<script setup lang="ts">
type Status = { at: string; cpu: { percent: number; cores: number; load: number[] }; memory: { total_mb: number; used_mb: number; used_percent: number; process_rss_mb: number; heap_used_mb: number }; uptime_s: number }
const status = shallowRef<Status | null>(null)
const error = ref('')
let timer: ReturnType<typeof setInterval> | undefined

async function load() {
  try {
    status.value = await $fetch<Status>('/api/status')
    error.value = ''
  } catch (e: any) {
    error.value = String(e?.message ?? e)
  }
}
const uptime = computed(() => {
  const s = status.value?.uptime_s ?? 0
  const days = Math.floor(s / 86400)
  const hours = Math.floor((s % 86400) / 3600)
  return days ? `${days} д ${hours} ч` : `${hours} ч`
})
onMounted(() => { void load(); timer = setInterval(load, 5000) })
onUnmounted(() => { if (timer) clearInterval(timer) })
</script>

<template>
  <div class="status">
    <p v-if="error" class="notice" role="alert">Статус недоступен: {{ error }}</p>
    <p v-if="!status && !error" class="muted" role="status">Загрузка…</p>
    <template v-if="status">
      <div class="split-grid">
        <UiCard class="panel">
          <h2>Процессор</h2>
          <strong class="metric">{{ status.cpu.percent }}%</strong>
          <p class="muted">{{ status.cpu.cores }} ядер · load average {{ status.cpu.load.join(' / ') }}</p>
          <div class="bar"><i :style="{ width: `${Math.min(status.cpu.percent, 100)}%` }" /></div>
        </UiCard>
        <UiCard class="panel">
          <h2>Оперативная память</h2>
          <strong class="metric">{{ status.memory.used_percent }}%</strong>
          <p class="muted">{{ status.memory.used_mb }} из {{ status.memory.total_mb }} МБ · процесс {{ status.memory.process_rss_mb }} МБ</p>
          <div class="bar"><i :style="{ width: `${Math.min(status.memory.used_percent, 100)}%` }" /></div>
        </UiCard>
      </div>
      <UiCard class="panel">
        <div class="panel-head"><h2>Узел</h2><span class="tag">{{ uptime }}</span></div>
        <dl>
          <div class="list-row"><dt>Uptime</dt><dd>{{ uptime }}</dd></div>
          <div class="list-row"><dt>Heap процесса</dt><dd>{{ status.memory.heap_used_mb }} МБ</dd></div>
          <div class="list-row"><dt>Обновлено</dt><dd>{{ new Date(status.at).toLocaleTimeString('ru-RU') }}</dd></div>
        </dl>
      </UiCard>
    </template>
  </div>
</template>

<style scoped>
.status { display: grid; gap: 16px; }
.bar { margin-top: 12px; height: 8px; border-radius: 999px; background: var(--border, #232838); overflow: hidden; }
.bar i { display: block; height: 100%; background: #3fb950; transition: width .3s ease; }
</style>
