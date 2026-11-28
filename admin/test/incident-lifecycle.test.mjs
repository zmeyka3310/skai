import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { activeOutage, changeIncident, deskOutages, loadOutages, setOutage } from '../../dsh-server/src/synth.js'

test('unscheduled incident and a scheduled outage coexist; promotion preserves an existing ETA', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'outage-overlap-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'outages.json'), address_key = 'невский пр|28'
  const now = Date.now(), from = new Date(now + 1000).toISOString(), until = new Date(now + 60000).toISOString()
  const scheduled = setOutage(file, { street: 'Невский', house: '28', from, until })
  const opened = changeIncident(file, { action: 'create', address_key }, now)
  assert.equal(opened.code, 201)
  await loadOutages(file)
  assert.equal(activeOutage(address_key, now + 2000).until, null)
  assert.equal(changeIncident(file, { action: 'finish', id: opened.id }, now + 2000).code, 200)
  const promoted = changeIncident(file, { action: 'promote', address_key, report_id: 'inc_00000000-0000-4000-8000-000000000001' }, now + 3000)
  assert.deepEqual(promoted, { code: 200, id: scheduled.id })
  assert.equal(setOutage(file, { street: 'Невский', house: '28', from, until: new Date(now + 90000).toISOString() }), null)
  await loadOutages(file)
  const active = deskOutages(now + 4000).filter(row => row.active)
  assert.equal(active.length, 1); assert.equal(active[0].id, scheduled.id)
  assert.deepEqual(active[0].report_ids, ['inc_00000000-0000-4000-8000-000000000001'])
  const facts = activeOutage(address_key, now + 4000)
  assert.equal(facts.from, from); assert.equal(facts.until, until); assert.equal(facts.eta_known, true)
  assert.equal(activeOutage(address_key, now + 60000), null)
})
