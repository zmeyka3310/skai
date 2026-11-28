<script setup lang="ts">
const props = defineProps<{ items: { label: string, value: number }[], labels?: Record<string, string>, building?: boolean }>()
const maximum = computed(() => Math.max(1, ...props.items.map(item => item.value)))
</script>

<template>
  <div v-if="items.length" class="rankings">
    <div v-for="(row, i) in items" :key="row.label" class="rank-line">
      <span>{{ labels?.[row.label] ?? (building ? row.label.charAt(0).toUpperCase() + row.label.slice(1).replace('|', ', ') : row.label) }}</span><b>{{ row.value }}</b>
      <div class="bar-track"><div :class="['bar-fill', `bar-${i % 3}`]" :style="{ width: `${row.value / maximum * 100}%` }" /></div>
    </div>
  </div>
  <p v-else class="empty">Нет данных за выбранный период.</p>
</template>
