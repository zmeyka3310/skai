export default defineEventHandler(async event => {
  requireAdmin(event)
  requireSameOrigin(event)
  const size = Number(getRequestHeader(event, 'content-length'))
  if (!Number.isInteger(size) || size <= 0 || size > 1024 || getRequestHeader(event, 'transfer-encoding')) throw createError({ statusCode: 413, statusMessage: 'Invalid body size' })
  const body = await readBody(event)
  if (!body || Object.keys(body).length !== 2 || !(
    (body.action === 'create' && typeof body.address_key === 'string') ||
    (body.action === 'finish' && typeof body.id === 'string') ||
    (body.action === 'promote' && typeof body.report_id === 'string')
  )) throw createError({ statusCode: 400, statusMessage: 'Invalid incident action' })
  const result = await incidentDesk(body)
  setResponseStatus(event, result.status)
  return result.data
})
