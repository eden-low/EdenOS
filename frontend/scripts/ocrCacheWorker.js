/* Generated alongside one OCR release and imported by Workbox. */
(() => {
  const release = self.EDEN_OCR_RELEASE
  const cacheName = 'edenos-paddle-' + release.version
  const cachedBase = release.base.replace('/ocr-assets/', '/ocr-assets/cache/')
  const files = new Map(release.paddle.map(asset => [cachedBase + asset.path, asset]))

  async function checked(cache, asset) {
    const response = await cache.match(new URL(release.base + asset.path, self.location.origin))
    if (!response || response.status !== 200 || response.redirected) return
    const mime = response.headers.get('content-type')?.split(';')[0]
    if (!asset.mime.includes(mime)) return
    const bytes = await response.arrayBuffer()
    if (bytes.byteLength !== asset.bytes) return
    const hash = await crypto.subtle.digest('SHA-256', bytes)
    if (Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('') !== asset.sha256) return
    return new Response(bytes, { headers: { 'Content-Type': mime, 'Cache-Control': 'no-store' } })
  }

  self.addEventListener('message', event => {
    if (event.data?.type !== 'EDEN_OCR_RESOURCE_STATUS' || !event.ports[0]) return
    event.waitUntil((async () => {
      let verified = 0
      try {
        if (event.data.version === release.version && await caches.has(cacheName)) {
          const cache = await caches.open(cacheName)
          for (const asset of release.paddle) if (await checked(cache, asset)) verified += asset.bytes
        }
      } catch { /* A missing or inaccessible cache is unprepared. */ }
      event.ports[0].postMessage({ version: release.version, verified })
    })())
  })

  self.addEventListener('fetch', event => {
    const url = new URL(event.request.url)
    if (url.origin !== self.location.origin || !url.pathname.startsWith('/ocr-assets/cache/')) return
    // This namespace has no physical files. Never fall through to the model origin.
    event.respondWith((async () => {
      try {
        const asset = files.get(url.pathname)
        if (asset && !url.search && event.request.method === 'GET' && await caches.has(cacheName)) {
          const response = await checked(await caches.open(cacheName), asset)
          if (response) return response
        }
      } catch { /* Keep the worker request local on failures. */ }
      return new Response(null, { status: 503 })
    })())
  })
})()
