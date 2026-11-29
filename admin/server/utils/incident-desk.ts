import { request } from 'node:http'

export type IncidentAction = { action: 'create', address_key: string } | { action: 'finish', id: string } | { action: 'promote', report_id: string }
export type IncidentBuilding = { address_key: string, street: string, house: string, district?: string | null }
export type IncidentBuildingResults = { buildings: IncidentBuilding[], truncated: boolean }

export function incidentBuildingSearch(street: string, house?: string) {
  return incidentDesk(undefined, `/buildings?${new URLSearchParams(house === undefined ? { street } : { street, house })}`)
}

export function incidentDesk(input?: IncidentAction, path = input ? '/outages' : '/desk') {
  const socketPath = process.env.SKAI_INCIDENT_SOCKET
  const unavailable = () => createError({ statusCode: 503, statusMessage: 'Incident desk unavailable' })
  if (!socketPath) throw unavailable()
  return new Promise<{ status: number, data: unknown }>((resolve, reject) => {
    const req = request({ socketPath, method: input ? 'POST' : 'GET', path, signal: AbortSignal.timeout(4000) }, res => {
      const chunks: Buffer[] = []
      res.on('data', chunk => chunks.push(chunk))
      res.on('error', () => reject(unavailable()))
      res.on('end', () => {
        if ([400, 404, 409].includes(res.statusCode!)) return reject(createError({ statusCode: res.statusCode, statusMessage: 'Invalid incident action or state' }))
        if (res.statusCode !== 200 && !(input && res.statusCode === 201)) return reject(unavailable())
        try { resolve({ status: res.statusCode, data: JSON.parse(Buffer.concat(chunks).toString()) }) } catch { reject(unavailable()) }
      })
    })
    req.on('error', () => reject(unavailable()))
    req.end(input ? JSON.stringify(input) : undefined)
  })
}
