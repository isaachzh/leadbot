import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../server.mjs'

test('local workspace persists contacts and keeps interactions when merging duplicates', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'lead-crm-test-'))
  let app
  let base
  const start = async () => {
    app = createApp(directory)
    await new Promise((resolve, reject) => {
      app.once('error', reject)
      app.listen(0, '127.0.0.1', resolve)
    })
    base = `http://127.0.0.1:${app.address().port}`
  }
  const stop = () => new Promise((resolve, reject) => app.close(error => error ? reject(error) : resolve()))
  const request = async (route, status, method = 'GET', data, headers = {}) => {
    const options = { method, headers }
    if (data !== undefined) {
      headers['Content-Type'] = 'application/json'
      options.body = JSON.stringify(data)
    }
    const res = await fetch(base + route, options)
    assert.equal(res.status, status)
    return res.headers.get('content-type').includes('json') ? res.json() : res.text()
  }
  try {
    await start()
    assert.match(await request('/', 200), /Lead CRM/)
    assert.match(await request('/app.js', 200), /renderContacts/)
    assert.match(await request('/styles.css', 200), /\.workspace/)
    await request('/data/leads.sqlite', 404)
    await request('/api/workspace', 403, 'GET', undefined, { Origin: 'https://unrelated.example' })
    assert.deepEqual((await request('/api/workspace', 200)).leads, [])
    const options = await request('/api/discovery/options', 200)
    assert.ok(options.categories.includes('cafes'))
    const found = await request('/api/discovery/search', 200, 'POST', { source: 'demo', category: 'cafes', area: 'Sample District' })
    assert.ok(found.results.length)
    assert.ok(found.results.every(lead => lead.area === 'Sample District'))
    assert.deepEqual((await request('/api/workspace', 200)).leads, [], 'Preview should not create contacts')
    await request('/api/discovery/search', 400, 'POST', { category: 'unknown', area: 'Sample District' })
    const { leads } = await request('/api/demo', 201, 'POST', {})
    assert.equal(leads.length, 3)
    await request('/api/demo', 400, 'POST', {})
    await request('/api/leads', 400, 'POST', { name: '' })
    await request('/api/leads', 400, 'POST', { name: 'Invalid rating', rating: 12 })

    const first = await request('/api/leads', 201, 'POST', { name: 'Test Workshop', category: 'Sample', phone: '012 000 0000', rating: 4.6, reviews: 82, followUp: '2000-01-01' })
    const second = await request('/api/leads', 201, 'POST', { name: 'test workshop', phone: '+60 12 000 0000' })
    assert.ok(first.score > second.score)
    const snapshot = await request('/api/workspace', 200)
    assert.ok(snapshot.followUps.includes(first.id))
    assert.deepEqual(snapshot.duplicates[0], { left: first.id, right: second.id, reasons: ['business name', 'phone'] })
    const edited = await request(`/api/leads/${first.id}`, 200, 'PATCH', { category: 'Demo', status: 'Won' })
    assert.equal(edited.category, 'Demo')
    assert.equal(edited.name, 'Test Workshop')
    await request('/api/leads/' + first.id, 409, 'PATCH', { ifUnchanged: { status: 'New' }, notes: 'Must never save' })
    const synced = await request('/api/leads/' + first.id, 200, 'PATCH', {
      ifUnchanged: { status: 'Won' }, notes: 'Synthetic companion edit',
      email: 'sample@example.invalid', address: '12 Fictional Road', workingHours: 'Mo-Fr 09:00-17:00'
    })
    assert.equal(synced.notes, 'Synthetic companion edit')
    assert.equal(synced.email, 'sample@example.invalid')
    assert.equal(synced.address, '12 Fictional Road')
    assert.equal(synced.workingHours, 'Mo-Fr 09:00-17:00')
    const updated = await request('/api/workspace', 200)
    assert.ok(!updated.followUps.includes(first.id))
    assert.equal(updated.bands.reduce((count, band) => count + band.won, 0), 2)

    await request(`/api/leads/${first.id}/activities`, 200, 'POST', { type: 'Call', note: 'First contact logged' })
    await request(`/api/leads/${second.id}/activities`, 200, 'POST', { type: 'Note', note: 'Second contact logged' })
    const merged = await request('/api/merge', 200, 'POST', { keep: first.id, remove: second.id })
    assert.deepEqual(merged.activities.map(item => item.note), ['Second contact logged', 'First contact logged'])
    assert.equal(merged.name, 'Test Workshop')
    await request(`/api/leads/${second.id}`, 404)
    await stop()
    await start()
    assert.equal((await request(`/api/leads/${first.id}`, 200)).activities.length, 2)
    await request(`/api/leads/${first.id}`, 200, 'DELETE', {})
    await request(`/api/leads/${first.id}`, 404)
  } finally {
    if (app?.listening) await stop()
    for (const file of readdirSync(directory)) unlinkSync(join(directory, file))
    rmdirSync(directory)
  }
})
