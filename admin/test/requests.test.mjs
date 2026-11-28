import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { requestRegister } from '../../dsh-server/src/requests.js'
import { lookupAddress } from '../../dsh-server/src/synth.js'

test('durable booking, exclusive capacity, partial updates and owner binding', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'skai-register-'))
  let now = Date.parse('2030-12-31T21:15:00Z')
  let crm = requestRegister(dir, () => now)
  t.after(async () => { crm.close(); await rm(dir, { recursive: true }) })
  const [a, b, c] = crm.windows().windows
  assert.equal(a.id, '2031-01-01T10:00')
  const address_ref = lookupAddress({ street: 'Невский', house: '28' }).address_ref
  const contact = { client_name: 'Демо', phone: '+12025550100', apartment: '3', address_ref }
  const visit = { ...contact, window_id: a.id, reason: 'Тест линии' }
  for (const street of ['Невский переулок', 'Невский Малый']) assert.equal(lookupAddress({ street, house: '28' }).known, false)
  assert.equal(crm.write('book', { ...visit, address_ref: lookupAddress({ street: 'Невский', house: '999' }).address_ref }, 'one').error, 'unknown_address_ref')
  for (const key of Object.keys(visit)) {
    const incomplete = { ...visit }; delete incomplete[key]
    assert.ok(crm.write('book', incomplete, 'one').error, key)
  }
  assert.ok(crm.write('lead', { ...contact, tariff_id: 'legacy-100' }, 'one').error)
  const lead = { ...contact, tariff_id: 'home-500' }
  assert.ok(crm.write('lead', lead, 'one').created)
  assert.equal(crm.write('lead', lead, 'one').created, false)
  const booked = crm.write('book', visit, 'one')
  const visit_id = booked.receipt.visit_id
  assert.equal(crm.write('book', visit, 'one').receipt.visit_id, visit_id)
  assert.equal(crm.write('book', visit, 'two').error, 'window_unavailable')
  assert.equal(crm.windows().windows.some(w => w.id === a.id), false)
  crm.close(); crm = requestRegister(dir, () => now)
  assert.equal(crm.write('edit', { visit_id, window_id: b.id }, 'two').error, 'visit_not_found')
  assert.ok(crm.write('book', { ...visit, window_id: c.id }, 'two').created)
  assert.equal(crm.write('edit', { visit_id, window_id: c.id }, 'one').error, 'window_unavailable')
  assert.equal(crm.write('edit', { visit_id, window_id: b.id }, 'one').receipt.visit_id, visit_id)
  assert.deepEqual(crm.windows().windows.filter(w => [a.id, b.id, c.id].includes(w.id)), [a])
  now = Date.parse(`${b.id}:00+03:00`)
  assert.equal(crm.write('edit', { visit_id, reason: 'Новое описание' }, 'one').error, 'visit_already_started')
})
