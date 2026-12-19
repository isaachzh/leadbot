import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { createStore, InputError } from './store.mjs'
import { discoverBusinesses, discoveryCategories, DiscoveryError } from './discovery.mjs'

const staticFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/companion/', ['../companion/index.html', 'text/html; charset=utf-8']],
  ['/companion/app.js', ['../companion/app.js', 'text/javascript; charset=utf-8']],
  ['/companion/styles.css', ['../companion/styles.css', 'text/css; charset=utf-8']],
  ['/companion/sw.js', ['../companion/sw.js', 'text/javascript; charset=utf-8']]
])

async function readJson(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
    throw new InputError('Send application/json.')
  }
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > 65_536) throw new InputError('Request is too large.')
    chunks.push(chunk)
  }
  let data
  try {
    data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new InputError('The request contains invalid JSON.')
  }
  if (!data || Array.isArray(data) || typeof data !== 'object') throw new InputError('Expected a JSON object.')
  return data
}

function json(response, status, item) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(item))
}

function notFound(response) {
  return json(response, 404, { error: 'Record or page not found.' })
}

function idFrom(value) {
  const id = Number(value)
  if (!Number.isSafeInteger(id) || id < 1) throw new InputError('Invalid record ID.')
  return id
}

export function createApp(dataDir, { searchBusinesses = discoverBusinesses } = {}) {
  const store = createStore(dataDir)
  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('Referrer-Policy', 'no-referrer')
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
    try {
      const port = server.address().port
      const allowedHosts = [`127.0.0.1:${port}`, `localhost:${port}`]
      const host = request.headers.host
      const origin = request.headers.origin
      if (!allowedHosts.includes(host) || (origin && origin !== `http://${host}`)) {
        return json(response, 403, { error: 'Only the local app may access this service.' })
      }
      const route = new URL(request.url, `http://${host}`).pathname
      const method = request.method
      if (method === 'GET' && route === '/companion') {
        response.writeHead(308, { Location: '/companion/' })
        return response.end()
      }
      if (method === 'GET' && staticFiles.has(route)) {
        const [name, type] = staticFiles.get(route)
        // The original desktop markup uses inline event handlers and CSS.
        // Scripts as elements and outbound network connections still require
        // the local origin. The mobile companion retains its stricter policy.
        if (route === '/') {
          response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; script-src-attr 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
        }
        response.writeHead(200, { 'Content-Type': type })
        return response.end(readFileSync(new URL(`./public/${name}`, import.meta.url)))
      }
      if (method === 'GET' && route === '/api/discovery/options') {
        return json(response, 200, { categories: discoveryCategories, live: Boolean(process.env.LEAD_CRM_OVERPASS_URL) })
      }
      if (method === 'POST' && route === '/api/discovery/search') {
        return json(response, 200, await searchBusinesses(await readJson(request)))
      }
      if (method === 'GET' && route === '/api/leads/export') {
        response.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="lead-crm-contacts.csv"'
        })
        return response.end(store.csvExport())
      }
      if (method === 'GET' && route === '/api/workspace') return json(response, 200, store.snapshot())
      if (method === 'POST' && route === '/api/leads') return json(response, 201, store.create(await readJson(request)))
      if (method === 'POST' && route === '/api/demo') {
        await readJson(request)
        return json(response, 201, store.seed())
      }
      if (method === 'POST' && route === '/api/merge') {
        const { keep, remove } = await readJson(request)
        const merged = store.merge(idFrom(keep), idFrom(remove))
        return merged ? json(response, 200, merged) : notFound(response)
      }
      const match = /^\/api\/leads\/(\d+)(\/activities)?$/.exec(route)
      if (match) {
        const id = idFrom(match[1])
        if (method === 'POST' && match[2]) {
          const updated = store.activity(id, await readJson(request))
          return updated ? json(response, 200, updated) : notFound(response)
        }
        if (!match[2] && method === 'GET') {
          const lead = store.find(id)
          return lead ? json(response, 200, lead) : notFound(response)
        }
        if (!match[2] && method === 'PATCH') {
          const { ifUnchanged, ...changes } = await readJson(request)
          if (ifUnchanged !== undefined) {
            const fields = ['status', 'followUp', 'notes']
            if (!ifUnchanged || Array.isArray(ifUnchanged) || typeof ifUnchanged !== 'object'
                || Object.keys(ifUnchanged).some(key => !fields.includes(key) || typeof ifUnchanged[key] !== 'string')) {
              throw new InputError('Invalid companion edit condition.')
            }
            const current = store.find(id)
            if (!current || Object.keys(ifUnchanged).some(key => current[key] !== ifUnchanged[key])) {
              return json(response, 409, { error: 'This contact changed on the desktop. Review the current record before syncing.' })
            }
          }
          const lead = store.change(id, changes)
          return lead ? json(response, 200, lead) : notFound(response)
        }
        if (!match[2] && method === 'DELETE') {
          await readJson(request)
          return store.remove(id) ? json(response, 200, { removed: true }) : notFound(response)
        }
      }
      return notFound(response)
    } catch (error) {
      if (error instanceof DiscoveryError) return json(response, error.status, { error: error.message })
      if (error instanceof InputError) return json(response, 400, { error: error.message })
      console.error(error)
      return json(response, 500, { error: 'Could not complete the request.' })
    }
  })
  server.once('close', store.close)
  return server
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const port = Number(process.env.PORT ?? 3040)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be between 1 and 65535.')
  const localData = process.env.LEAD_CRM_DATA_DIR ?? fileURLToPath(new URL('./data/', import.meta.url))
  const app = createApp(localData)
  app.listen(port, '127.0.0.1', () => console.log(`Lead CRM is ready at http://127.0.0.1:${port}`))
}
