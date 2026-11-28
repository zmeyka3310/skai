export default defineEventHandler(async event => {
  requireAdmin(event)
  requireSameOrigin(event)
  const size = Number(getRequestHeader(event, 'content-length'))
  if (!Number.isInteger(size) || size <= 0 || size > 1024 || getRequestHeader(event, 'transfer-encoding')) throw createError({ statusCode: 413, statusMessage: 'Invalid body size' })
  const body = await readBody(event)
  if (typeof body?.address_key !== 'string' || typeof body?.until !== 'string') throw createError({ statusCode: 400, statusMessage: 'Missing outage details' })
  const result = await incidentDesk({ address_key: body.address_key, until: body.until })
  setResponseStatus(event, 201)
  return result
})
