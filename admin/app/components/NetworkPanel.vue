<script setup lang="ts">
import { Radio, ShieldAlert, Siren, Clock3, ArrowUpRight } from 'lucide-vue-next'

defineProps<{ network: {
  active: number
  demoAlert: { address: string, at: string, count: number | null, threshold: number | null } | null
  outages: { address: string, from: string, until: string, status: string, etaKnown: boolean }[]
  signals: { address: string, count: number | null, threshold: number | null, observedAt: string, stale: boolean, flagged: boolean }[]
  notifications: { at: string, address: string | null, count: number | null }[]
}, full?: boolean, outageState?: string, signalState?: string }>()
const address = (s: string | null) => s ? s.charAt(0).toUpperCase() + s.slice(1).replace('|', ', ') : 'Адрес не указан'
const date = (s: string) => new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(s))
const statuses: Record<string, string> = { active: 'Активна', scheduled: 'Запланирована', ended: 'Завершена' }
</script>

<template>
  <div v-if="network.demoAlert" class="incident-banner" role="alert">
    <span class="icon-box warning"><Siren :size="22" /></span>
    <div><div class="eyebrow">ДЕМО · НОВЫЙ СИГНАЛ ИЗ ЗВОНКА</div><strong>Возможная авария · {{ address(network.demoAlert.address) }}</strong>
      <p>Порог достигнут: {{ network.demoAlert.count }} из {{ network.demoAlert.threshold }}. В SkyNet не отправлено.</p></div>
    <span class="mono">{{ date(network.demoAlert.at) }}</span>
  </div>
  <div class="split-grid">
    <UiCard class="panel">
      <div class="panel-head"><div><div class="eyebrow"><ShieldAlert :size="14" /> СЕТЬ / ПОДТВЕРЖДЕНО</div><h2>Официальные аварии</h2></div><span :class="['tag', network.active ? 'warning' : 'mint']">{{ outageState && outageState !== 'ok' ? 'Нет данных' : `Активные: ${network.active}` }}</span></div>
      <div v-if="network.outages.length" class="list">
        <div v-for="outage in network.outages.slice(0, full ? 30 : 4)" :key="outage.address" class="list-row">
          <span :class="['status-dot', outage.status]" />
          <div class="row-main"><b>{{ address(outage.address) }}</b><small>{{ date(outage.from) }} → {{ outage.etaKnown ? date(outage.until) : 'ETA неизвестно' }}</small></div>
          <span :class="['tag', outage.status === 'active' ? 'warning' : 'neutral']">{{ statuses[outage.status] }}</span>
        </div>
      </div><p v-else class="empty">{{ outageState && outageState !== 'ok' ? 'Снимок аварий недоступен.' : 'Нет аварий за выбранный период.' }}</p>
    </UiCard>
    <UiCard class="panel">
      <div class="panel-head"><div><div class="eyebrow"><Radio :size="14" /> СЕТЬ / РАННЕЕ ОБНАРУЖЕНИЕ</div><h2>Сигналы по домам</h2></div><span class="tag purple">По обращениям</span></div>
      <div v-if="network.signals.length" class="list">
        <div v-for="signal in network.signals.slice(0, full ? 16 : 4)" :key="signal.address" class="list-row signal-row">
          <div class="row-main"><b>{{ address(signal.address) }}</b><small>{{ signal.stale ? 'Устарел' : signal.flagged ? 'Порог достигнут' : 'Наблюдение' }} · {{ date(signal.observedAt) }}</small></div>
          <div class="signal-meter"><span>{{ signal.count ?? '—' }} / {{ signal.threshold ?? '—' }}</span><div class="bar-track"><div :class="['bar-fill', signal.flagged && !signal.stale ? 'bar-warn' : 'bar-1']" :style="{ width: `${Math.min(100, 100 * (signal.count ?? 0) / Math.max(1, signal.threshold ?? 1))}%` }" /></div></div>
        </div>
      </div><p v-else class="empty">{{ signalState && signalState !== 'ok' ? 'Снимок сигналов недоступен.' : 'Нет сохранённых сигналов.' }}</p>
    </UiCard>
  </div>
  <UiCard v-if="full" class="panel">
    <div class="panel-head"><div><div class="eyebrow"><ArrowUpRight :size="14" /> SKYNET / OUTBOX</div><h2>Лента уведомлений</h2></div></div>
    <div v-if="network.notifications.length" class="list">
      <div v-for="notice in network.notifications" :key="`${notice.at}-${notice.address}`" class="list-row"><Clock3 :size="17" /><div class="row-main"><b>{{ address(notice.address) }}</b><small>Возможная авария · {{ notice.count ?? '—' }} квартир</small></div><span class="mono">{{ date(notice.at) }}</span></div>
    </div><p v-else class="empty">Нет записей в очереди уведомлений за период.</p>
  </UiCard>
</template>
