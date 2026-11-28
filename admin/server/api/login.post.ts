import { cookieName, lifetime, sessions } from '../utils/sessions.mjs'

export default defineEventHandler(async event => {
  requireSameOrigin(event)
  const length = Number(getRequestHeader(event, 'content-length'))
  if (!Number.isInteger(length) || length <= 0 || length > 4096 || getRequestHeader(event, 'transfer-encoding')) {
    throw createError({ statusCode: 413, statusMessage: 'Invalid login body size' })
  }
  if (!getRequestHeader(event, 'content-type')?.startsWith('application/json')) {
    throw createError({ statusCode: 415, statusMessage: 'Expected JSON' })
  }
  let body
  try { body = JSON.parse(await readRawBody(event) ?? '') }
  catch { throw createError({ statusCode: 400, statusMessage: 'Invalid JSON' }) }
  const result = sessions.login(body?.password, adminPassword(), adminClient(event))
  if (!result.token) throw createError({ statusCode: result.status, statusMessage: result.status === 503 ? 'Login not configured' : result.status === 429 ? 'Try again shortly' : 'Invalid password' })
  sessions.revoke(getCookie(event, cookieName))
  setCookie(event, cookieName, result.token, { httpOnly: true, secure: adminSecureCookie(), sameSite: 'strict', maxAge: lifetime, path: '/admin' })
  return { authenticated: true, conversations: conversationArchiveEnabled(event) }
})
