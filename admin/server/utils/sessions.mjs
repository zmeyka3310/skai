import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

const digest = value => createHash('sha256').update(value).digest()
export const cookieName = 'skai_admin_session'
export const lifetime = 8 * 60 * 60

export function createSessions(clock = Date.now) {
  const sessions = new Map()
  const failures = new Map()
  return {
    login(password, expected, client = 'local') {
      const now = clock()
      if (!expected || expected.length < 12) return { status: 503 }
      for (const [key, attempts] of failures) if (now - attempts.at(-1) >= 60_000) failures.delete(key)
      const attempts = (failures.get(client) ?? []).filter(at => now - at < 60_000)
      if (attempts.length >= 12) return { status: 429 }
      if (typeof password !== 'string' || !timingSafeEqual(digest(password), digest(expected))) {
        if (!failures.has(client) && failures.size >= 2048) failures.delete(failures.keys().next().value)
        attempts.push(now)
        failures.set(client, attempts)
        return { status: 401 }
      }
      failures.delete(client)
      for (const [id, until] of sessions) if (until <= now) sessions.delete(id)
      if (sessions.size >= 1024) sessions.delete(sessions.keys().next().value)
      const token = randomBytes(32).toString('base64url')
      sessions.set(token, now + lifetime * 1000)
      return { status: 200, token }
    },
    verify(token) { return typeof token === 'string' && (sessions.get(token) ?? 0) > clock() },
    revoke(token) { sessions.delete(token) },
  }
}

export const sessions = createSessions()
