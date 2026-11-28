import { listConversations } from '../../utils/conversations.mjs'

export default defineEventHandler(event => {
  const dir = requireConversationArchive(event)
  const { page = '1' } = getQuery(event)
  if (typeof page !== 'string' || !/^[1-9]\d{0,8}$/.test(page)) throw createError({ statusCode: 400, statusMessage: 'Invalid page' })
  return listConversations(dir, Number(page))
})
