export default defineEventHandler(async event => {
  requireAdmin(event)
  return (await incidentDesk()).data
})
