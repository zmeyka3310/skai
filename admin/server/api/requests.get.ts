import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'

export default defineEventHandler(event => {
  requireAdmin(event)
  const { page = '1' } = getQuery(event)
  if (typeof page !== 'string' || !/^[1-9]\d{0,6}$/.test(page)) throw createError({ statusCode: 400, statusMessage: 'Invalid page' })
  const dir = process.env.SKAI_CRM_DIR
  let db: DatabaseSync | undefined
  try {
    if (!dir) throw new Error('Register not configured')
    db = new DatabaseSync(join(dir, 'requests.sqlite'), { readOnly: true })
    db.exec('PRAGMA busy_timeout=1500')
    const rows = db.prepare(`SELECT id, kind, updated_at, created_at, client_name, phone, street, house, apartment,
      tariff_id, reason, window_id, window_end FROM requests ORDER BY updated_at DESC, id DESC LIMIT 26 OFFSET ?`).all((Number(page) - 1) * 25)
    return { rows: rows.slice(0, 25), hasNext: rows.length > 25 }
  } catch {
    throw createError({ statusCode: 503, statusMessage: 'Request register unavailable' })
  } finally { db?.close() }
})
