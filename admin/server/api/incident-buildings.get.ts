export default defineEventHandler(async event => {
  requireAdmin(event)
  const query = getQuery(event)
  const street = typeof query.street === 'string' ? query.street.trim() : ''
  const house = typeof query.house === 'string' ? query.house.trim() : undefined
  if (Object.keys(query).some(key => !['street', 'house'].includes(key)) || street.length < 2 || street.length > 160 || !/[\p{L}\d]/u.test(street) || /[\p{Cc}|]/u.test(street) || (query.house !== undefined && (house === undefined || house.length > 20 || !/^\d{1,5}\p{L}?(?: *(?:[/.-]|к(?:орп(?:ус)?\.?)?|с(?:тр(?:оение)?\.?)?) *\d{1,5}\p{L}?| +лит(?:ера)?\.? *\p{L})?$/iu.test(house)))) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid building search' })
  }
  return (await incidentBuildingSearch(street, house)).data
})
