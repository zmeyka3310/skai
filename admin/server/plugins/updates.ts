import { adminSecureCookie, conversationArchiveDir } from '../utils/admin-auth'
import { isConversationFile, isInsightsFile, watchDirectory } from '../utils/insights-watcher'
import { cookieName, sessions } from '../utils/sessions.mjs'

// Read the cookie without trusting query parameters or forwarded headers.
function token(headers: Headers) {
  const entry = headers.get('cookie')?.split(';').map(part => part.trim()).find(part => part.startsWith(`${cookieName}=`))
  const value = entry?.slice(cookieName.length + 1)
  return value && /^[\w-]{43}$/.test(value) ? value : undefined
}

const updates = defineWebSocketHandler({
  upgrade(request) {
    const host = request.headers.get('host')
    const protocol = adminSecureCookie() ? 'https' : 'http'
    if (!host || request.headers.get('origin') !== `${protocol}://${host}`) return new Response(null, { status: 403 })
    if (!sessions.verify(token(request.headers))) return new Response(null, { status: 401 })
  },
  open(peer) {
    const session = token(peer.request.headers)
    const send = (signal: string) => {
      if (!sessions.verify(session)) {
        peer.close(1008, 'Session expired')
        return
      }
      try { peer.send(signal) } catch { peer.close() }
    }
    const archive = conversationArchiveDir(peer.remoteAddress, peer.request.headers.get('x-real-ip') ?? undefined)
    const insights = watchDirectory(process.env.NUXT_ANALYTICS_DIR, isInsightsFile, () => send('insights-changed'))
    const conversations = watchDirectory(archive, isConversationFile, () => send('conversations-changed'))
    const timer = setInterval(() => { insights?.resume(); conversations?.resume(); send('heartbeat') }, 20_000)
    peer.context.cleanup = () => { insights?.stop(); conversations?.stop(); clearInterval(timer) }
    send('ready')
  },
  close(peer) { (peer.context.cleanup as (() => void) | undefined)?.() },
})

export default defineNitroPlugin(({ h3App }) => {
  const path = `${useRuntimeConfig().app.baseURL.replace(/\/$/, '')}/api/updates`
  // Nitro's upgrade resolver can stop at the static asset middleware under /admin.
  // Only this exact endpoint may upgrade; ordinary HTTP routing stays unchanged.
  h3App.websocket.resolve = (info) => {
    const url = 'request' in info ? info.request.url : info.url
    if (url) {
      try {
        if (new URL(url, 'http://localhost').pathname === path) return updates.__websocket__!
      } catch { /* Reject malformed upgrade URLs. */ }
    }
    return { upgrade: () => new Response(null, { status: 404 }) }
  }
})
