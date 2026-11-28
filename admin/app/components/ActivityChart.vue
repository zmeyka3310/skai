<script setup lang="ts">
const props = defineProps<{
  rows: { at: string, chat: number, voice: number, leads: number }[]
  range: string
}>()
const focused = ref<number | null>(null)
const series = computed(() => {
  const rows = props.rows
  const max = Math.max(1, ...rows.map(row => Math.max(row.chat, row.voice)))
  const step = Math.max(1, Math.ceil(max / 4))
  const x = (i: number) => 49 + i * (708 / Math.max(1, rows.length - 1))
  const y = (v: number) => 178 - v / (step * 4) * 158
  const line = (key: 'chat' | 'voice') => rows.map((row, i) => `${i ? 'L' : 'M'}${x(i)},${y(row[key])}`).join(' ')
  return { x, y, chat: line('chat'), voice: line('voice'), ticks: [0, step, step * 2, step * 3, step * 4] }
})
const label = (at: string) => new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', ...(props.range === '24h' ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short' }) }).format(new Date(at))
</script>

<template>
  <div class="activity-chart">
    <svg viewBox="0 0 784 211" role="img" aria-label="График обращений в чате и по телефону за выбранный период">
      <defs><linearGradient id="chat-fill" x2="0" y2="1"><stop stop-color="#64e9bd" stop-opacity=".29"/><stop offset="100%" stop-color="#64e9bd" stop-opacity="0"/></linearGradient></defs>
      <g v-for="tick in series.ticks" :key="tick">
        <line x1="49" x2="757" :y1="series.y(tick)" :y2="series.y(tick)" stroke="#26333c" stroke-dasharray="3 5" />
        <text x="37" :y="series.y(tick) + 4" text-anchor="end">{{ tick }}</text>
      </g>
      <template v-if="rows.length">
        <path :d="`${series.chat} L757,178 L49,178 Z`" fill="url(#chat-fill)" />
        <path :d="series.voice" stroke="#a997f8" stroke-width="2.3" stroke-linejoin="round" fill="none" />
        <path :d="series.chat" stroke="#70ebc2" stroke-width="2.8" stroke-linejoin="round" fill="none" />
        <g v-for="(row, i) in rows" :key="row.at">
          <text v-if="i % Math.ceil(rows.length / 6) === 0 || i === rows.length - 1" :x="series.x(i)" y="201" text-anchor="middle">{{ label(row.at) }}</text>
          <template v-if="focused === i">
            <line :x1="series.x(i)" :x2="series.x(i)" y1="20" y2="178" stroke="#748791" stroke-dasharray="3 4" />
            <circle :cx="series.x(i)" :cy="series.y(row.chat)" r="4" fill="#70ebc2" />
            <circle :cx="series.x(i)" :cy="series.y(row.voice)" r="4" fill="#a997f8" />
          </template>
          <rect :x="series.x(i) - 354 / (rows.length - 1)" y="10" :width="708 / (rows.length - 1)" height="174" fill="transparent" @mouseenter="focused = i" @mouseleave="focused = null"><title>{{ label(row.at) }} · Чат: {{ row.chat }} · Звонки: {{ row.voice }}</title></rect>
        </g>
      </template>
    </svg>
  </div>
</template>
