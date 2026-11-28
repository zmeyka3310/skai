import { cookieName, sessions } from '../utils/sessions.mjs'

export default defineEventHandler(event => {
  requireSameOrigin(event)
  sessions.revoke(getCookie(event, cookieName))
  deleteCookie(event, cookieName, { httpOnly: true, secure: adminSecureCookie(), sameSite: 'strict', path: '/admin' })
  return { authenticated: false }
})
