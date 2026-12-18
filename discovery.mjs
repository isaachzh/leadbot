import { InputError } from './store.mjs'

const categories = new Map(Object.entries({
  cafes: ['amenity', 'cafe'],
  restaurants: ['amenity', 'restaurant'],
  clinics: ['amenity', 'clinic'],
  dentists: ['amenity', 'dentist'],
  pharmacies: ['amenity', 'pharmacy'],
  gyms: ['leisure', 'fitness_centre'],
  hairdressers: ['shop', 'hairdresser'],
  bakeries: ['shop', 'bakery'],
  florists: ['shop', 'florist'],
  barbers: ['shop', 'hairdresser'],
  hotels: ['tourism', 'hotel'],
  supermarkets: ['shop', 'supermarket']
}))

export const discoveryCategories = [...categories.keys()]

export class DiscoveryError extends Error {
  constructor(message, status = 502) {
    super(message)
    this.status = status
  }
}

const attribution = '© OpenStreetMap contributors'
const attributionUrl = 'https://www.openstreetmap.org/copyright'
const cache = new Map()
let activeRequest = false
let lastRequestStarted = 0
let retryAfter = 0

function searchInput({ category, area, source = 'demo', limit = 10 }) {
  const selected = typeof category === 'string' ? category.trim().toLowerCase() : ''
  const location = typeof area === 'string' ? area.normalize('NFC').trim() : ''
  if (!categories.has(selected)) throw new InputError('Choose a supported business category.')
  if (!/^[\p{L}\p{M}\p{N} .()’'-]{2,80}$/u.test(location)) {
    throw new InputError('Enter a city or town with 2 to 80 characters.')
  }
  if (source !== 'demo' && source !== 'osm') throw new InputError('Choose demo or OpenStreetMap.')
  if (!Number.isInteger(limit) || limit < 1 || limit > 20) {
    throw new InputError('Choose a result limit from 1 to 20.')
  }
  return { category: selected, area: location, source, limit }
}

function demoResults({ category, area, limit }) {
  return [
    { name: 'Demo Paper Lantern', rating: 4.8, reviews: 83, website: 'https://paper-lantern.example' },
    { name: 'Demo North Window', rating: 4.5, reviews: 26, website: '' },
    { name: 'Demo Fern Corner', rating: 4.2, reviews: 14, website: 'https://fern-corner.example' }
  ].slice(0, limit).map(row => ({
    ...row, category, area, address: '', phone: '', email: '', workingHours: '', sourceUrl: ''
  }))
}

function cleanTag(value, max = 200) {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function webLink(value) {
  const cleaned = cleanTag(value)
  if (!cleaned) return ''
  try {
    const url = new URL(cleaned)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? cleaned : ''
  } catch {
    return ''
  }
}

function resultFromElement(element, { category, area }) {
  const tags = element?.tags ?? {}
  const name = cleanTag(tags.name)
  if (!name || !['node', 'way', 'relation'].includes(element.type) ||
      !Number.isSafeInteger(element.id) || element.id <= 0) return null
  const street = [cleanTag(tags['addr:housenumber']), cleanTag(tags['addr:street'])].filter(Boolean).join(' ')
  const address = cleanTag([street, cleanTag(tags['addr:postcode']), cleanTag(tags['addr:city'])].filter(Boolean).join(', '))
  return {
    name, category, area, address,
    phone: cleanTag(tags['contact:phone'] || tags.phone),
    email: cleanTag(tags['contact:email'] || tags.email),
    website: webLink(tags['contact:website'] || tags.website),
    workingHours: cleanTag(tags.opening_hours),
    rating: null, reviews: null,
    sourceUrl: `https://www.openstreetmap.org/${element.type}/${element.id}`
  }
}

function providerUrl(value) {
  if (!value) throw new DiscoveryError('Configure LEAD_CRM_OVERPASS_URL to enable OpenStreetMap search.', 503)
  let url
  try {
    url = new URL(value)
  } catch {
    throw new DiscoveryError('Set LEAD_CRM_OVERPASS_URL to a valid Overpass interpreter URL.', 503)
  }
  const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopback)) ||
      url.username || url.password || url.search || url.hash) {
    throw new DiscoveryError('Use an HTTPS Overpass URL or a loopback HTTP URL, without credentials or parameters.', 503)
  }
  return url
}

export async function discoverBusinesses(input, { fetchImpl = fetch, endpoint = process.env.LEAD_CRM_OVERPASS_URL } = {}) {
  const search = searchInput(input)
  if (search.source === 'demo') {
    return { source: 'demo', attribution: 'Fictional examples', attributionUrl: '', results: demoResults(search) }
  }

  const url = providerUrl(endpoint)
  const [key, value] = categories.get(search.category)
  const query = `[out:json][timeout:15];area["name"=${JSON.stringify(search.area)}]["boundary"="administrative"]->.searchArea;` +
    `nwr["${key}"="${value}"]["name"](area.searchArea);out tags ${search.limit};`
  const cacheKey = `${url.href} ${query}`
  const now = Date.now()
  const cached = cache.get(cacheKey)
  if (cached && cached.until > now) return cached.response
  if (activeRequest || now < Math.max(lastRequestStarted + 5000, retryAfter)) {
    throw new DiscoveryError('Discovery is busy. Wait a moment before making another request.', 429)
  }

  activeRequest = true
  lastRequestStarted = now
  try {
    const upstream = await fetchImpl(url, {
      method: 'POST',
      body: new URLSearchParams({ data: query }),
      headers: { 'User-Agent': 'Lead-CRM-Local/1.0 (+https://github.com/isaachzh/leadbot)', Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(22_000)
    })
    if (upstream.status === 429 || upstream.status === 406) {
      retryAfter = Date.now() + 30_000
      await upstream.body?.cancel()
      throw new DiscoveryError('The discovery provider asked us to slow down. Wait at least 30 seconds.', 429)
    }
    if (!upstream.ok) {
      await upstream.body?.cancel()
      throw new DiscoveryError(`The discovery provider returned HTTP ${upstream.status}. Try again later.`)
    }
    if (!upstream.headers.get('Content-Type')?.includes('application/json')) {
      await upstream.body?.cancel()
      throw new DiscoveryError('The discovery provider did not return JSON. Verify the interpreter URL.')
    }
    const result = await upstream.json()
    if (!Array.isArray(result.elements) || result.remark) {
      throw new DiscoveryError('The discovery provider did not complete the search. Try again later.')
    }
    const results = []
    const seen = new Set()
    for (const element of result.elements) {
      const entry = resultFromElement(element, search)
      if (!entry || seen.has(entry.sourceUrl)) continue
      seen.add(entry.sourceUrl)
      results.push(entry)
      if (results.length === search.limit) break
    }
    const response = { source: 'osm', attribution, attributionUrl, results }
    if (cache.size >= 32) cache.delete(cache.keys().next().value)
    cache.set(cacheKey, { until: Date.now() + 10 * 60_000, response })
    return response
  } catch (error) {
    if (error instanceof DiscoveryError) throw error
    throw new DiscoveryError('Could not reach the discovery provider. Check your connection or try again later.')
  } finally {
    activeRequest = false
  }
}
