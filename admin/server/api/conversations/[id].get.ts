import { readConversation } from '../../utils/conversations.mjs'

export default defineEventHandler(async event => {
  const dir = requireConversationArchive(event)
  const { before } = getQuery(event)
  if (before !== undefined && (typeof before !== 'string' || !/^[1-9]\d{0,14}$/.test(before))) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid cursor' })
  }
  const thread = await readConversation(dir, getRouterParam(event, 'id') ?? '', before === undefined ? undefined : Number(before))
  if (!thread) throw createError({ statusCode: 404, statusMessage: 'Conversation not found' })
  return thread
})
