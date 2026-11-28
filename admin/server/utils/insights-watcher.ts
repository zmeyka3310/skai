import { statSync, watch, type FSWatcher } from 'node:fs'
import { threadPattern } from './conversations.mjs'

const files = new Set(['events.jsonl', 'outages.json', 'signals.json', 'demo-alert.json'])
export const isInsightsFile = (filename: string) => files.has(filename)
export const isConversationFile = (filename: string) => filename.endsWith('.jsonl') && threadPattern.test(filename.slice(0, -6))

type Subscription = { matches: (file: string) => boolean, notify: () => void }
const directories = new Map<string, ReturnType<typeof createWatcher>>()

function createWatcher(dir: string) {
  const listeners = new Set<Subscription>()
  const pending = new Set<Subscription>()
  let watcher: FSWatcher | undefined
  let directoryId: string | undefined
  let debounce: ReturnType<typeof setTimeout> | undefined
  let lastCheck = 0

  function identity() {
    const stat = statSync(dir, { throwIfNoEntry: false })
    return stat?.isDirectory() ? `${stat.dev}:${stat.ino}` : undefined
  }

  function stop() {
    watcher?.close()
    watcher = undefined
    directoryId = undefined
    clearTimeout(debounce)
    debounce = undefined
    pending.clear()
  }

  function start() {
    if (watcher) return false
    try {
      const id = identity()
      if (!id) return false
      const current = watch(dir, { persistent: false }, (_event, file) => {
        if (watcher !== current) return
        for (const listener of listeners) if (!file || listener.matches(file)) pending.add(listener)
        if (debounce || !pending.size) return
        debounce = setTimeout(() => {
          debounce = undefined
          for (const listener of pending) listener.notify()
          pending.clear()
        }, 150)
      })
      current.on('error', () => { if (watcher === current) stop() })
      watcher = current
      directoryId = id
      return true
    } catch { return false }
  }

  return {
    subscribe(subscription: Subscription) {
      listeners.add(subscription)
      // A watcher starting after the directory appeared also catches existing peers up.
      if (start()) for (const listener of listeners) if (listener !== subscription) listener.notify()
      return () => {
        listeners.delete(subscription)
        pending.delete(subscription)
        if (!listeners.size) { stop(); directories.delete(dir) }
      }
    },
    resume() {
      if (Date.now() - lastCheck < 5000) return
      lastCheck = Date.now()
      if (watcher) {
        try { if (identity() !== directoryId) stop() } catch { stop() }
      }
      if (start()) for (const listener of listeners) listener.notify()
    },
  }
}

export function watchDirectory(dir: string | undefined, matches: Subscription['matches'], notify: Subscription['notify']) {
  if (!dir) return
  let watcher = directories.get(dir)
  if (!watcher) { watcher = createWatcher(dir); directories.set(dir, watcher) }
  return { stop: watcher.subscribe({ matches, notify }), resume: watcher.resume }
}
