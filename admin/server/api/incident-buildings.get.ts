export default defineEventHandler(async event => {
  requireAdmin(event)
  const query = getQuery(event)
  const street = typeof query.street === 'string' ? query.street.trim() : ''
  const house = typeof query.house === 'string' ? query.house.trim() : ''
  if (Object.keys(query).length !== 2 || !street || street.length > 160 || /[\p{Cc}|]/u.test(street) || house.length > 20 || !/^\d{1,5}\p{L}?(?: *(?:[/.-]|к(?:орп(?:ус)?\.?)?|с(?:тр(?:оение)?\.?)?) *\d{1,5}\p{L}?| +лит(?:ера)?\.? *\p{L})?$/iu.test(house)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid building search' })
  }
  return (await incidentBuildingSearch(street, house)).data
})
