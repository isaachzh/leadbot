// Cache the companion shell only. API traffic always goes to the local server.
const cacheName = 'lead-crm-companion-shell-v1'
const files = ['./', './app.js', './styles.css'].map(file => new URL(file, self.location.href).href)

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(files)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys()
    await Promise.all(names.filter(name => name.startsWith('lead-crm-companion-shell-') && name !== cacheName)
      .map(name => caches.delete(name)))
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || !files.includes(event.request.url)) return
  event.respondWith((async () => {
    const cache = await caches.open(cacheName)
    try {
      const response = await fetch(event.request)
      if (response.ok) await cache.put(event.request, response.clone())
      return response
    } catch {
      return (await cache.match(event.request)) || Response.error()
    }
  })())
})
