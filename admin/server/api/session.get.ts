export default defineEventHandler(event => {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  const authenticated = isAdmin(event)
  return { authenticated, conversations: authenticated && conversationArchiveEnabled(event) }
})
