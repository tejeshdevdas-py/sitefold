const prefix = 'sitefold:' + self.registration.scope + ':'
const key = prefix + 'BUILD_ID'
const pages = APP_ASSETS
const urls = new Set(pages.map((path) => new URL(path, self.registration.scope).href))

self.addEventListener('install', (event) => {
  // The HTML and entry filenames stay stable across releases. Revalidate
  // them when installing a new build so they import the matching chunks.
  const requests = pages.map((path) => new Request(new URL(path, self.registration.scope), {
    cache: 'reload',
  }))
  event.waitUntil(caches.open(key).then((cache) => cache.addAll(requests)))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(
        keys.filter((k) => k.startsWith(prefix) && k !== key).map((k) => caches.delete(k)),
      )
      // Take control of the first page, including its deferred 3D imports.
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || !urls.has(request.url)) return
  event.respondWith(
    (async () => {
      const cache = await caches.open(key)
      const hit = await cache.match(request.url)
      return hit || fetch(request)
    })(),
  )
})
