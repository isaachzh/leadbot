import test from 'node:test'
import assert from 'node:assert/strict'
import { discoverBusinesses, DiscoveryError } from '../discovery.mjs'
import { InputError } from '../store.mjs'

const sample = { category: 'cafes', area: 'Example Town' }

test('demo discovery previews fictional contacts without calling a provider', async () => {
  const options = { fetchImpl: () => assert.fail('Demo cannot make network requests') }
  const response = await discoverBusinesses({ ...sample, limit: 2 }, options)
  assert.equal(response.source, 'demo')
  assert.equal(response.results.length, 2)
  assert.match(response.results[0].name, /^Demo /)
  assert.equal(response.results[0].area, sample.area)
  assert.deepEqual(response, await discoverBusinesses({ ...sample, limit: 2 }, options))
})

test('discovery rejects invalid search inputs and requires a configured live provider', async () => {
  await assert.rejects(discoverBusinesses({ ...sample, area: 'Town"];out;' }), InputError)
  await assert.rejects(discoverBusinesses({ ...sample, limit: 300 }), InputError)
  await assert.rejects(discoverBusinesses({ ...sample, source: 'remote' }), InputError)
  await assert.rejects(discoverBusinesses({ ...sample, source: 'osm' }, { endpoint: '' }),
    error => error instanceof DiscoveryError && error.status === 503)
})

test('live provider maps public tags and keeps unavailable reviews blank', async t => {
  let requests = 0
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const input = { ...sample, source: 'osm', limit: 3 }
  const options = {
    endpoint: 'https://overpass.example/interpreter',
    fetchImpl: async (url, init) => {
      requests++
      assert.equal(url.origin, 'https://overpass.example')
      assert.equal(init.method, 'POST')
      assert.match(init.body.get('data'), /area\["name"="Example Town"\]/)
      assert.match(init.body.get('data'), /\["amenity"="cafe"\].*out tags 3;/)
      assert.equal(init.redirect, 'error')
      return Response.json({ elements: [
        { id: 42, type: 'node', tags: {
          name: 'Demo Fern Cafe', 'addr:housenumber': '3', 'addr:street': 'Example Street',
          'addr:city': 'Example Town', 'contact:phone': '+1 202 555 0101',
          'contact:email': 'hello@demo-fern.example', 'contact:website': 'https://demo-fern.example',
          opening_hours: 'Mo-Fr 08:00-17:00'
        } },
        { id: 42, type: 'node', tags: { name: 'Duplicate node' } },
        { id: 57, type: 'way', tags: { name: 'Second demo', website: 'javascript:alert(1)' } },
        { id: 12, type: 'node', tags: { amenity: 'cafe' } }
      ] })
    }
  }
  const result = await discoverBusinesses(input, options)
  assert.equal(result.source, 'osm')
  assert.equal(result.attributionUrl, 'https://www.openstreetmap.org/copyright')
  assert.equal(result.results.length, 2)
  assert.deepEqual(result.results[0], {
    name: 'Demo Fern Cafe', category: 'cafes', area: 'Example Town',
    address: '3 Example Street, Example Town', phone: '+1 202 555 0101',
    email: 'hello@demo-fern.example', website: 'https://demo-fern.example',
    workingHours: 'Mo-Fr 08:00-17:00', rating: null, reviews: null,
    sourceUrl: 'https://www.openstreetmap.org/node/42'
  })
  assert.equal(result.results[1].website, '')
  assert.deepEqual(await discoverBusinesses(input, options), result)
  assert.equal(requests, 1)

  await assert.rejects(discoverBusinesses({ ...input, area: 'Other Town' }, options),
    error => error instanceof DiscoveryError && error.status === 429)

  now += 6000
  const throttled = { ...options, fetchImpl: async () => new Response('Too many queries', { status: 429 }) }
  await assert.rejects(discoverBusinesses({ ...input, area: 'Other Town' }, throttled),
    error => error instanceof DiscoveryError && error.status === 429)
  now += 6000
  await assert.rejects(discoverBusinesses({ ...input, area: 'Another Town' }, {
    ...options, fetchImpl: () => assert.fail('Should honour provider cooldown')
  }), error => error instanceof DiscoveryError && error.status === 429)
})
