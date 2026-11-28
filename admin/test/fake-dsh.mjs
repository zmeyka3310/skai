import { createInterface } from 'node:readline'
import { readFile } from 'node:fs/promises'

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
    const client = { client_name: 'Тестовый клиент', phone: '+1 (202) 555-0100', apartment: '17' }
    if (text.endsWith('TEST_INCIDENT')) {
      const address = await (await fetch(`http://127.0.0.1:${process.env.PORT}/v1/facts/address?street=Невский+проспект&house=28`)).json()
      const result = await action('incidents', { address_ref: address.address_ref, symptom: 'offline', severity: 'high' })
      if (!result.ok || !(await result.json()).id) throw new Error('Incident rejected')
    }
    if (text.endsWith('TEST_LEAD')) {
      const address = await (await fetch(`http://127.0.0.1:${process.env.PORT}/v1/facts/address?street=Невский+проспект&house=28`)).json()
      if (!(await action('leads', { ...client, tariff_id: 'home-500', address_ref: address.address_ref })).ok) throw new Error('Lead rejected')
    }
    if (text.endsWith('TEST_VISIT')) {
      const address = await (await fetch(`http://127.0.0.1:${process.env.PORT}/v1/facts/address?street=Невский+проспект&house=28`)).json()
      const { windows } = await (await fetch(`http://127.0.0.1:${process.env.PORT}/v1/visit/windows`)).json()
      const booked = await action('visit/book', { ...client, reason: 'Проверка линии', window_id: windows[0].id, address_ref: address.address_ref })
      if (!booked.ok) throw new Error('Visit rejected')
      if ((await booked.json()).status !== 'awaiting_confirmation') throw new Error('Unexpected booking')
    }
    if (/TEST_EDIT visit_[\w-]+$/.test(text)) {
      const { windows } = await (await fetch(`http://127.0.0.1:${process.env.PORT}/v1/visit/windows`)).json()
      const edited = await action('visit/edit', { visit_id: text.split(' ').at(-1), window_id: windows[1].id, apartment: '19' })
      if (!edited.ok || (await edited.json()).status !== 'awaiting_confirmation') throw new Error('Edit rejected')
    }
    if (text.endsWith('TEST_INVALID')) {
      for (const [path, body] of [['leads', { tariff_id: 'home-500' }], ['visit/book', { window_id: 'w1' }]]) {
        if ((await action(path, body)).status !== 400) throw new Error('Invalid action accepted')
      }
    }
    function action(path, body) { return fetch(`http://127.0.0.1:${process.env.PORT}/v1/${path}`, { method: 'POST', headers: { 'x-skai-agent-session': sessionId, 'content-type': 'application/json' }, body: JSON.stringify(body) }) }
    const image = request.params.contentBlocks.find(block => block.type === 'image')
    const photo = image?.mimeType === 'image/jpeg' && image.data === await readFile(new URL('../../client/site/img/devices_WR3000.jpg', import.meta.url), 'base64')
    send({ method: 'session.query.completed', params: { sessionId, finalResponse: photo ? 'Test photo received' : 'Проверил адрес.', finishReason: text.endsWith('TEST_FAILURE') ? 'timeout' : 'completed' } })
  }
  send({ id: request.id, result: {} })
}
