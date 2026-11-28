import { createInterface } from 'node:readline'

for await (const line of createInterface({ input: process.stdin })) {
  const request = JSON.parse(line)
  const send = fields => console.log(JSON.stringify({ jsonrpc: '2.0', ...fields }))
  if (request.method === 'session/query') {
    const sessionId = request.params.sessionId
    const text = request.params.contentBlocks.map(block => block.text ?? '').join('\n')
    if (text.endsWith('TEST_HANG')) { send({ id: request.id, result: {} }); continue }
    if (text.endsWith('TEST_EXIT')) process.exit(1)
    if (text.endsWith('TEST_TOOLS')) {
      for (const name of ['skai_lookup_address', 'unregistered', 'skai_router', 'skai_router']) {
        send({ method: 'session.event', params: { sessionId, event: { type: 'tool/call', data: { name, arguments: 'NOT_FOR_ARCHIVE' } } } })
      }
    }
    const apartments = [...text.matchAll(/квартира (\d+)/g)]
    if (text.includes('Невском') && apartments.length) {
      const flat = apartments.at(-1)[1]
      for (const apartment of ['', flat, flat]) {
        const query = new URLSearchParams({ street: 'Невский проспект', house: '28', apartment, session: sessionId })
        const response = await fetch(`http://127.0.0.1:${process.env.PORT}/v1/facts/address?${query}`)
        if (!response.ok) throw new Error('Address lookup did not succeed')
      }
    }
    if (text.endsWith('TEST_LEAD')) {
      const address = await (await fetch(`http://127.0.0.1:${process.env.PORT}/v1/facts/address?street=Невский+проспект&house=28`)).json()
      await action('leads', { tariff_id: 'home-500', address_ref: address.address_ref })
    }
    if (text.endsWith('TEST_VISIT')) {
      const address = await (await fetch(`http://127.0.0.1:${process.env.PORT}/v1/facts/address?street=Невский+проспект&house=28`)).json()
      await action('visit/book', { window_id: 'w1', address_ref: address.address_ref })
    }
    if (text.endsWith('TEST_INVALID')) {
      for (const [path, body] of [['leads', { tariff_id: 'home-500' }], ['visit/book', { window_id: 'w1' }]]) {
        if ((await action(path, body)).status !== 400) throw new Error('Invalid action accepted')
      }
    }
    function action(path, body) { return fetch(`http://127.0.0.1:${process.env.PORT}/v1/${path}`, { method: 'POST', headers: { 'x-skai-agent-session': sessionId, 'content-type': 'application/json' }, body: JSON.stringify(body) }) }
    send({ method: 'session.query.completed', params: { sessionId, finalResponse: 'Проверил адрес.', finishReason: text.endsWith('TEST_FAILURE') ? 'timeout' : 'completed' } })
  }
  send({ id: request.id, result: {} })
}
