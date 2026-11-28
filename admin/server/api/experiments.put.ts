export default defineEventHandler(async event => {
  requireAdmin(event)
  const body = await readBody(event)
  const base = (process.env.SKAI_DSH_URL ?? 'http://127.0.0.1:8099').replace(/\/+$/, '')
  return await $fetch(`${base()}/v1/ops/config`, { method: 'PUT', body, timeout: 5000 })
})
