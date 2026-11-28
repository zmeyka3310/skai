export default defineEventHandler(event => {
  const ready = adminPassword().length >= 12
  if (!ready) setResponseStatus(event, 503)
  return { ready }
})
