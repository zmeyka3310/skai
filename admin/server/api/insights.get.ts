import { getInsights, ranges, channels } from '../utils/insights.mjs'

export default defineEventHandler(async event => {
  requireAdmin(event)
  const { range = '24h', channel = 'all' } = getQuery(event)
  if (typeof range !== 'string' || typeof channel !== 'string' || !Object.hasOwn(ranges, range) || !channels.includes(channel)) {
    throw createError({ statusCode: 400, statusMessage: 'Unsupported filters' })
  }
  return getInsights({ dir: process.env.NUXT_ANALYTICS_DIR, demo: process.env.NUXT_DEMO === '1', range, channel })
})
