import { statSync, watch, type FSWatcher } from 'node:fs'

const files = new Set(['events.jsonl', 'outages.json', 'signals.json', 'demo-alert.json'])
const listeners = new Set<() => void>()
let watcher: FSWatcher | undefined
let directoryId: string | undefined
let lastCheck = 0
let debounce: ReturnType<typeof setTimeout> | undefined

function identity(dir: string) {
  const stat = statSync(dir, { throwIfNoEntry: false })
  return stat?.isDirectory() ? `${stat.dev}:${stat.ino}` : undefined
}

function stopWatcher() {
  watcher?.close()
  watcher = undefined
  directoryId = undefined
}

function startWatcher() {
  const dir = process.env.NUXT_ANALYTICS_DIR
  if (!dir || watcher) return false
  try {
    const id = identity(dir)
    if (!id) return false
    const current = watch(dir, { persistent: false }, (_event, file) => {
      if ((file && !files.has(file)) || debounce) return
      debounce = setTimeout(() => {
        debounce = undefined
        for (const notify of listeners) notify()
      }, 150)
    })
    current.on('error', () => {
      if (watcher === current) stopWatcher()
    })
    watcher = current
    directoryId = id
    return true
  } catch { return false }
}

export function watchInsights(listener: () => void) {
  listeners.add(listener)
  startWatcher()
  return () => {
    listeners.delete(listener)
    if (listeners.size) return
    stopWatcher()
    clearTimeout(debounce)
    debounce = undefined
  }
}

export function resumeInsightsWatcher() {
  const dir = process.env.NUXT_ANALYTICS_DIR
  if (!dir || !listeners.size || Date.now() - lastCheck < 5000) return
  lastCheck = Date.now()
  if (watcher) {
    try { if (identity(dir) !== directoryId) stopWatcher() } catch { stopWatcher() }
  }
  if (startWatcher()) for (const notify of listeners) notify()
}
