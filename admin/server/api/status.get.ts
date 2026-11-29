import { cpus, freemem, loadavg, totalmem, uptime } from 'node:os'

let previous = { at: Date.now(), busy: 0, total: 0 }

const cpuTimes = () => cpus().reduce((sum, cpu) => {
  const t = cpu.times
  return { busy: sum.busy + t.user + t.nice + t.sys + t.irq, total: sum.total + t.user + t.nice + t.sys + t.irq + t.idle }
}, { busy: 0, total: 0 })

export default defineEventHandler(event => {
  requireAdmin(event)
  const now = Date.now()
  const current = cpuTimes()
  const deltaBusy = current.busy - previous.busy
  const deltaTotal = current.total - previous.total
  const cpuPercent = deltaTotal > 0 ? Math.round((deltaBusy / deltaTotal) * 1000) / 10 : 0
  previous = { at: now, ...current }
  const total = totalmem()
  const free = freemem()
  const memory = process.memoryUsage()
  return {
    at: new Date(now).toISOString(),
    cpu: {
      percent: cpuPercent,
      cores: cpus().length,
      load: loadavg().map(value => Math.round(value * 100) / 100),
    },
    memory: {
      total_mb: Math.round(total / 1048576),
      used_mb: Math.round((total - free) / 1048576),
      used_percent: Math.round(((total - free) / total) * 1000) / 10,
      process_rss_mb: Math.round(memory.rss / 1048576),
      heap_used_mb: Math.round(memory.heapUsed / 1048576),
    },
    uptime_s: Math.round(uptime()),
  }
})
