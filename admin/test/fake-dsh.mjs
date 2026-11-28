import { createInterface } from 'node:readline'

for await (const line of createInterface({ input: process.stdin })) {
  const request = JSON.parse(line)
  const send = fields => console.log(JSON.stringify({ jsonrpc: '2.0', ...fields }))
  if (request.method === 'session/query') {
    const sessionId = request.params.sessionId
    if (request.params.contentBlocks.some(block => block.text?.includes('Невском'))) {
      for (const apartment of ['', '17', '17']) {
        const query = new URLSearchParams({ street: 'Невский проспект', house: '28', apartment, session: sessionId })
        const response = await fetch(`http://127.0.0.1:${process.env.PORT}/v1/facts/address?${query}`)
        if (!response.ok) throw new Error('Address lookup did not succeed')
      }
    }
    send({ method: 'session.query.completed', params: { sessionId, finalResponse: 'Проверил адрес.', finishReason: 'completed' } })
  }
  send({ id: request.id, result: {} })
}
