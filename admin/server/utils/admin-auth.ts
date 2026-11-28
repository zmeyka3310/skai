import type { H3Event } from 'h3'
import { isIP } from 'node:net'
import { cookieName, sessions } from './sessions.mjs'
import { staffNetworks } from './staff-network.mjs'

const staffAllowed = staffNetworks(process.env.SKAI_STAFF_NETWORKS)
const trustedProxy = staffNetworks(process.env.SKAI_ADMIN_PROXY_PEERS)

export function isAdmin(event: H3Event) {
  return sessions.verify(getCookie(event, cookieName))
}

export function requireAdmin(event: H3Event) {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  if (!isAdmin(event)) throw createError({ statusCode: 401, statusMessage: 'Login required' })
}

export function requireSameOrigin(event: H3Event) {
  const origin = getRequestHeader(event, 'origin')
  const protocol = adminSecureCookie() ? 'https' : 'http'
  const host = getRequestHeader(event, 'host')
  if (!host || origin !== `${protocol}://${host}`) throw createError({ statusCode: 403, statusMessage: 'Origin rejected' })
}

export function adminSecureCookie() { return process.env.NUXT_SECURE_COOKIE !== '0' }
export function adminPassword() { return process.env.NUXT_ADMIN_PASSWORD ?? '' }
export function conversationArchiveDir(peerAddress: string | undefined, realIp: string | undefined) {
  const viewDemo = process.env.SKAI_VIEW_DEMO_CONVERSATIONS ?? process.env.SKAI_DEMO_CHAT_ARCHIVE
  if (viewDemo === '1') return process.env.SKAI_DEMO_CONVERSATIONS_DIR || undefined
  const dir = process.env.SKAI_CONVERSATIONS_DIR
  if (!dir) return
  if (process.env.SKAI_VIEW_CONVERSATIONS === '1' && staffAllowed?.(clientAddress(peerAddress, realIp, true))) return dir
}

function archiveDirForEvent(event: H3Event) {
  return conversationArchiveDir(event.node.req.socket.remoteAddress, getRequestHeader(event, 'x-real-ip'))
}

export function conversationArchiveEnabled(event: H3Event) {
  return Boolean(archiveDirForEvent(event))
}

export function requireConversationArchive(event: H3Event) {
  requireAdmin(event)
  const dir = archiveDirForEvent(event)
  if (!dir) throw createError({ statusCode: 404, statusMessage: 'Archive unavailable' })
  return dir
}

export function adminClient(event: H3Event, trustedOnly = false) {
  return clientAddress(event.node.req.socket.remoteAddress, getRequestHeader(event, 'x-real-ip'), trustedOnly)
}

function clientAddress(peerAddress: string | undefined, ip: string | undefined, trustedOnly: boolean) {
  const peer = (peerAddress ?? '').replace(/^::ffff:(?=\d)/i, '')
  // Enabled only on the unexposed service behind Traefik. Its entrypoint must not trust arbitrary forwarded headers.
  if (process.env.SKAI_ADMIN_TRAEFIK === '1') {
    if (ip && isIP(ip) && trustedProxy?.(peer)) return ip
    if (trustedOnly) return ''
  }
  return peer || 'local'
}
