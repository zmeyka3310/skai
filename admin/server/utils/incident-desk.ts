import { request } from 'node:http'

export function incidentDesk(input?: { address_key: string, until: string }) {
  const socketPath = process.env.SKAI_INCIDENT_SOCKET
  const unavailable = () => createError({ statusCode: 503, statusMessage: 'Incident desk unavailable' })
  if (!socketPath) throw unavailable()
  return new Promise((resolve, reject) => {
    const req = request({ socketPath, method: input ? 'POST' : 'GET', path: input ? '/outages' : '/desk', signal: AbortSignal.timeout(4000) }, res => {
      const chunks: Buffer[] = []
      res.on('data', chunk => chunks.push(chunk))
      res.on('error', () => reject(unavailable()))
      res.on('end', () => {
        if (res.statusCode === 400) return reject(createError({ statusCode: 400, statusMessage: 'Invalid building or recovery time' }))
        if (res.statusCode !== (input ? 201 : 200)) return reject(unavailable())
        try { resolve(JSON.parse(Buffer.concat(chunks).toString())) } catch { reject(unavailable()) }
      })
    })
    req.on('error', () => reject(unavailable()))
    req.end(input ? JSON.stringify(input) : undefined)
  })
}
