const base = () => (process.env.SKAI_DSH_URL ?? 'http://127.0.0.1:8099').replace(/\/+$/, '')

export default defineEventHandler(async event => {
  requireAdmin(event)
  try {
    const [interactions, config] = await Promise.all([
      $fetch(`${base()}/v1/ops/interactions`, { timeout: 5000 }),
      $fetch(`${base()}/v1/ops/config`, { timeout: 5000 }),
    ])
    return { interactions, config, source: 'dsh' }
  } catch (error) {
    return { error: String(error?.message ?? error), source: 'dsh' }
  }
})
