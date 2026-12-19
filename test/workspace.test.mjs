import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../server.mjs'
import { createStore, openingHoursStatus } from '../store.mjs'
import { DatabaseSync } from 'node:sqlite'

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
    assert.match(await request('/', 200), /LEAD CRM/i)
    assert.match(await request('/app.js', 200), /renderLeads/)
    assert.match(await request('/styles.css', 200), /\.pipe-hero/)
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
    await request('/api/leads', 400, 'POST', { name: 'Invalid amount', dealUpfront: -100 })
    await request('/api/leads', 400, 'POST', { name: 'Invalid date', closedDate: '2026-02-30' })

    const first = await request('/api/leads', 201, 'POST', { name: 'Test Workshop', category: 'Sample', phone: '012 000 0000', rating: 4.6, reviews: 82, followUp: '2000-01-01' })
    const second = await request('/api/leads', 201, 'POST', { name: 'test workshop', phone: '+60 12 000 0000' })
    assert.ok(first.score > second.score)
    assert.equal(first.dealUpfront, 0)
    assert.equal(first.dealMonthly, 0)
    assert.equal(first.closedDate, '')
    assert.match(first.createdAt, /^\d{4}-\d{2}-\d{2}T/)
    assert.equal(first.activityCount, 0)
    const snapshot = await request('/api/workspace', 200)
    assert.ok(snapshot.followUps.includes(first.id))
    assert.deepEqual(snapshot.duplicates[0], { left: first.id, right: second.id, reasons: ['business name', 'phone'] })
    const edited = await request(`/api/leads/${first.id}`, 200, 'PATCH', { category: 'Demo', status: 'Won' })
    assert.equal(edited.category, 'Demo')
    assert.equal(edited.name, 'Test Workshop')
    await request('/api/leads/' + first.id, 409, 'PATCH', { ifUnchanged: { status: 'New' }, notes: 'Must never save' })
    const synced = await request('/api/leads/' + first.id, 200, 'PATCH', {
      ifUnchanged: { status: 'Won' }, notes: 'Synthetic companion edit',
      dealUpfront: 102.34, dealMonthly: 12.50, closedDate: '2001-02-03',
      email: 'sample@example.invalid', address: '12 Fictional Road', workingHours: 'Mo-Fr 09:00-17:00'
    })
    assert.equal(synced.notes, 'Synthetic companion edit')
    assert.equal(synced.email, 'sample@example.invalid')
    assert.equal(synced.address, '12 Fictional Road')
    assert.equal(synced.workingHours, 'Mo-Fr 09:00-17:00')
    assert.equal(synced.dealUpfront, 102.34)
    assert.equal(synced.dealMonthly, 12.5)
    assert.equal(synced.closedDate, '2001-02-03')
    assert.equal(synced.createdAt, first.createdAt)
    const updated = await request('/api/workspace', 200)
    assert.ok(!updated.followUps.includes(first.id))
    assert.equal(updated.bands.reduce((count, band) => count + band.won, 0), 2)

    await request(`/api/leads/${first.id}/activities`, 200, 'POST', { type: 'Call', note: 'First contact logged' })
    await request(`/api/leads/${second.id}/activities`, 200, 'POST', { type: 'Note', note: 'Second contact logged' })
    const merged = await request('/api/merge', 200, 'POST', { keep: first.id, remove: second.id })
    assert.deepEqual(merged.activities.map(item => item.note), ['Second contact logged', 'First contact logged'])
    assert.equal(merged.name, 'Test Workshop')
    assert.equal(merged.activityCount, 2)
    assert.equal(merged.dealMonthly, 12.5)
    const activitySnapshot = await request('/api/workspace', 200)
    assert.equal(activitySnapshot.activity.today, 3)
    assert.equal(activitySnapshot.activity.week, 3)
    assert.equal(activitySnapshot.leads.find(lead => lead.id === first.id).activityCount, 2)
    const formula = await request('/api/leads', 201, 'POST', { name: '=1+1', notes: 'He said "hi", then left.', phone: '+60 12 000 0000' })
    const csvResponse = await fetch(base + '/api/leads/export')
    assert.equal(csvResponse.status, 200)
    assert.match(csvResponse.headers.get('content-disposition'), /attachment; filename="lead-crm-contacts.csv"/)
    const csv = await csvResponse.text()
    assert.ok(csv.includes(`"'=1+1"`))
    assert.ok(csv.includes('"He said ""hi"", then left."'))
    assert.ok(csv.includes(`"'+60 12 000 0000"`))
    assert.ok(csv.includes('"102.34","12.5","2001-02-03"'))
    await request('/api/leads/' + formula.id, 200, 'DELETE', {})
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


test('opening hours handle working days, overnight ranges and unsupported rules', () => {
  const at = (day, hour, minute = 0) => new Date(2026, 5, day, hour, minute)
  assert.equal(at(1, 0).getDay(), 1)
  assert.equal(openingHoursStatus('Mo-Fr 09:00-17:00', at(1, 10)), 'open')
  assert.equal(openingHoursStatus('Mo-Fr 09:00-17:00', at(2, 16, 30)), 'closing_soon')
  assert.equal(openingHoursStatus('Mo-Fr 09:00-17:00', at(6, 10)), 'closed')
  assert.equal(openingHoursStatus('Fr 18:00-02:00', at(6, 1)), 'open')
  assert.equal(openingHoursStatus('Fr 18:00-02:00', at(6, 2, 1)), 'closed')
  assert.equal(openingHoursStatus('Mo-Fr 09:00-17:00; PH off', at(1, 10)), 'unknown')
  assert.equal(openingHoursStatus('24/7', at(6, 23, 55)), 'open')
  assert.equal(openingHoursStatus('Monday Open 9:00 AM – 5:00 PM | Tuesday Closed', at(1, 11)), 'open')
  assert.equal(openingHoursStatus('Monday 9 PM – 2 AM | Tuesday Closed', at(2, 1, 30)), 'closing_soon')
  assert.equal(openingHoursStatus('', at(1, 11)), 'unknown')
})

test('migrates a pre-upgrade local database without inventing dates or financial history', () => {
  const directory = mkdtempSync(join(tmpdir(), 'lead-crm-migration-'))
  let store
  try {
    const db = new DatabaseSync(join(directory, 'leads.sqlite'))
    try {
      db.exec(`
        CREATE TABLE leads (
          id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, category TEXT NOT NULL,
          area TEXT NOT NULL, phone TEXT NOT NULL, website TEXT NOT NULL, rating REAL NOT NULL,
          reviews INTEGER NOT NULL, status TEXT NOT NULL, followUp TEXT NOT NULL, notes TEXT NOT NULL
        );
        INSERT INTO leads (name, category, area, phone, website, rating, reviews, status, followUp, notes)
          VALUES ('Legacy Example', '', 'Sample District', '', '', 0, 0, 'New', '', 'Legacy note')
      `)
    } finally {
      db.close()
    }
    store = createStore(directory)
    const record = store.find(1)
    assert.equal(record.name, 'Legacy Example')
    assert.equal(record.notes, 'Legacy note')
    assert.equal(record.createdAt, '')
    assert.equal(record.closedDate, '')
    assert.equal(record.dealUpfront, 0)
    assert.equal(record.dealMonthly, 0)
    assert.equal(store.change(1, { status: 'Won', dealUpfront: 12.25 }).dealUpfront, 12.25)
    assert.equal(store.create({ name: 'New Example' }).createdAt.slice(0, 4), String(new Date().getFullYear()))
  } finally {
    store?.close()
    for (const file of readdirSync(directory)) unlinkSync(join(directory, file))
    rmdirSync(directory)
  }
})
