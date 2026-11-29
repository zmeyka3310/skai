import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { activeOutage, changeIncident, deskOutages, loadCoverage, loadOutages, lookupAddress, searchDeskBuildings, setOutage } from '../../dsh-server/src/synth.js'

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

test('staff search uses canonical address matching and caps the number of candidates', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'desk-lookup-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const houses = Array.from({ length: 21 }, (_, i) => ({ street: `${'улица '.repeat(i)}Тестовая`, house: '1' }))
  const file = join(dir, 'coverage.json')
  await writeFile(file, JSON.stringify({ districts: [{ name: 'Тестовый', quarters: [{ houses }] }] }))
  await loadCoverage(file)
  assert.deepEqual(searchDeskBuildings('проспект Невский', '28'), { buildings: [
    { address_key: 'невский пр|28', street: 'Невский проспект', house: '28', district: 'Центральный' },
  ], truncated: false })
  assert.equal(lookupAddress({ street: 'Тестовая', house: '1' }).known, false)
  const results = searchDeskBuildings('Тестовая', '1')
  assert.equal(results.buildings.length, 20)
  assert.equal(results.truncated, true)
  assert.equal(new Set(results.buildings.map(row => row.address_key)).size, 20)
  assert.deepEqual(searchDeskBuildings('Тестовая', '2'), { buildings: [], truncated: false })
  assert.deepEqual(searchDeskBuildings('Невс').buildings, searchDeskBuildings('Невский проспект', '28').buildings)
  assert.equal(searchDeskBuildings('Тестовая').truncated, true)
  assert.deepEqual(searchDeskBuildings('Тестовая улица', '1').buildings.map(row => row.street), ['улица Тестовая'])
  assert.deepEqual(searchDeskBuildings('проспект Невс', '28').buildings, searchDeskBuildings('Невс').buildings)
  assert.deepEqual(searchDeskBuildings('Невский про', '28').buildings, searchDeskBuildings('Невс').buildings)
  assert.equal(searchDeskBuildings('Садовая ули', '12').buildings[0].street, 'Садовая улица')
})
