<script setup lang="ts">
type Network = Awaited<ReturnType<typeof import('../../server/utils/insights.mjs').getInsights>>['network']
const props = defineProps<{ network: Network, full?: boolean, signalsOnly?: boolean, outageState?: string, signalState?: string }>()
const signals = computed(() => props.network.signals.filter(row => !row.stale).slice(0, props.full ? 16 : 4))
const address = (s: string | null) => s ? s.charAt(0).toUpperCase() + s.slice(1).replace('|', ', ') : '—'
const date = (s: string) => new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(s))
const statuses: Record<string, string> = { active: 'Активна', scheduled: 'Запланирована', ended: 'Завершена' }
</script>

<template>
  <UiCard v-if="network.demoAlert" class="panel" role="alert">
    <div class="panel-head"><h2>{{ address(network.demoAlert.address) }}</h2><span class="tag">Демо-сигнал</span></div>
    <div class="list-row"><span>Возможная авария</span><span>{{ network.demoAlert.count }} из {{ network.demoAlert.threshold }}</span></div>
  </UiCard>
  <p v-if="full && (signalsOnly || !network.outages.length) && !signals.length && !network.notifications.length" class="empty">
    {{ [outageState, signalState].some(state => state && state !== 'ok') ? 'Данные о сигналах недоступны' : 'Нет сетевых сигналов' }}
  </p>
  <div v-if="signals.length || (!signalsOnly && network.outages.length)" class="split-grid">
    <UiCard v-if="signals.length" class="panel">
      <div class="panel-head"><h2>Сообщения о сбоях</h2><span class="tag">{{ signals.length }}</span></div>
      <div class="table-wrap"><table>
        <thead><tr><th>Дом</th><th>Квартиры / порог</th><th>Статус</th><th>МСК</th></tr></thead>
        <tbody><tr v-for="signal in signals" :key="signal.address">
          <td>{{ address(signal.address) }}</td><td>{{ signal.count ?? '—' }} / {{ signal.threshold ?? '—' }}</td>
          <td>{{ signal.flagged ? 'Возможная авария' : 'Ниже порога' }}</td><td>{{ date(signal.observedAt) }}</td>
        </tr></tbody>
      </table></div>
    </UiCard>
    <UiCard v-if="!signalsOnly && network.outages.length" class="panel">
      <div class="panel-head"><h2>Подтверждённые аварии</h2></div>
      <div v-for="outage in network.outages.slice(0, full ? 30 : 4)" :key="`${outage.address}-${outage.from}`" class="list-row">
        <div class="row-main">{{ address(outage.address) }}<small>{{ date(outage.from) }} → {{ outage.until && (outage.etaKnown || outage.status === 'ended') ? date(outage.until) : 'Срок неизвестен' }}</small></div>
        <span class="tag">{{ statuses[outage.status] }}</span>
      </div>
    </UiCard>
  </div>
  <UiCard v-if="full && network.notifications.length" class="panel">
    <div class="panel-head"><h2>Зарегистрированные сигналы</h2></div>
    <div v-for="notice in network.notifications" :key="`${notice.at}-${notice.address}`" class="list-row">
      <span class="row-main">{{ address(notice.address) }}</span><span>{{ notice.count ?? '—' }} кв.</span><time class="mono" :datetime="notice.at">{{ date(notice.at) }}</time>
    </div>
  </UiCard>
</template>
