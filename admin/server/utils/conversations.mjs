import { open, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { constants } from 'node:fs'

export const threadPattern = /^(chat|voice)-[0-9a-f]{64}$/
const pageSize = 25
const maxBytes = 1024 * 1024
const allowedTools = new Set(['skai_lookup_address', 'skai_list_tariffs', 'skai_router', 'skai_create_lead',
  'skai_create_incident', 'skai_visit_windows', 'skai_book_visit', 'skai_edit_visit', 'skai_billing_links'])

export async function listConversations(dir, page) {
  let files
  try { files = await readdir(dir, { withFileTypes: true }) }
  catch (error) { if (error.code === 'ENOENT') return { threads: [], page, hasNext: false }; throw error }
  const candidates = files.filter(file => file.isFile() && file.name.endsWith('.jsonl') && threadPattern.test(file.name.slice(0, -6)))
  const threads = []
  for (let i = 0; i < candidates.length; i += 64) {
    const batch = await Promise.all(candidates.slice(i, i + 64).map(async file => {
      try {
        const info = await stat(join(dir, file.name))
        if (!info.size) return null
        return { id: file.name.slice(0, -6), channel: file.name.startsWith('voice-') ? 'voice' : 'chat', updatedAt: info.mtime.toISOString() }
      } catch (error) { if (error.code === 'ENOENT') return null; throw error }
    }))
    threads.push(...batch.filter(Boolean))
  }
  threads.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id))
  return { threads: threads.slice((page - 1) * pageSize, page * pageSize), page, hasNext: threads.length > page * pageSize }
}

export async function readConversation(dir, id, before) {
  if (!threadPattern.test(id)) return null
  let fd
  try {
    fd = await open(join(dir, `${id}.jsonl`), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    const info = await fd.stat()
    if (!info.isFile()) return null
    const end = Math.min(info.size, before ?? info.size)
    const start = Math.max(0, end - maxBytes)
    const buf = Buffer.alloc(end - start)
    const { bytesRead } = await fd.read(buf, 0, buf.length, start)
    const turns = []
    let right = bytesRead ? buf.lastIndexOf(10, bytesRead - 1) : -1
    let next = null
    while (bytesRead && right >= 0) {
      const left = right ? buf.lastIndexOf(10, right - 1) : -1
      if (left < 0 && start) { next = start + right + 1; break }
      try {
        const row = JSON.parse(buf.toString('utf8', left + 1, right))
        if (typeof row.at === 'string' && Number.isFinite(Date.parse(row.at)) && typeof row.user === 'string' && typeof row.reply === 'string') {
          const tools = Array.isArray(row.tools) ? row.tools.slice(0, 24).filter(name => allowedTools.has(name)) : []
          turns.push({ at: row.at, user: row.user, reply: row.reply, truncated: row.truncated === true, ...(tools.length ? { tools } : {}) })
        }
      } catch { /* incomplete/corrupt row */ }
      if (turns.length === pageSize) { if (left >= 0) next = start + left + 1; break }
      right = left
    }
    if (!turns.length && next === end) next = null
    return { turns, next }
  } catch (error) {
    if (['ENOENT', 'ELOOP'].includes(error.code)) return null
    throw error
  } finally { await fd?.close() }
}
