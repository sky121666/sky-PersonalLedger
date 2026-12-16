'use strict'
// Only these exact bytes may enter Cache Storage. Bump the cache version on edits.
const prefix = 'personal-ledger:offline-shell:'
const cacheName = prefix + '3'
const files = new Map([
  ['entry.html', ['text/html', 'de6c44b0e18dabc8f73d06815be8002ad61e57886e501a16a1ac4c22ed6e1f30']],
  ['entry.css', ['text/css', '2a8553b8495b78962ec91f54dcce85662a8d2a09474d010088e2689caa7137bf']],
  ['entry.js', ['text/javascript', 'a14a5d6519bec8d54407a0aeda87b3976e1679acdd97c43a30990a141cb2d77f']],
].map(([name, spec]) => [new URL(name, self.location.href).href, spec]))

async function install() {
  const assets = await Promise.all([...files].map(async ([url, [mime, hash]]) => {
    // Self-hosted installations can protect static files with an entry cookie.
    // Only verified bytes go into a new response, never headers or cookies.
    const response = await fetch(url, { credentials: 'same-origin', mode: 'same-origin', redirect: 'error', cache: 'no-store' })
    if (response.status !== 200 || response.url !== url) throw Error('Unexpected offline asset')
    const bytes = await response.arrayBuffer()
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    if (Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('') !== hash) throw Error('Offline version mismatch')
    return [url, new Response(bytes, { headers: { 'Content-Type': mime + '; charset=utf-8', 'X-Content-Type-Options': 'nosniff' } })]
  }))
  const cache = await caches.open(cacheName)
  await Promise.all(assets.map(([url, response]) => cache.put(url, response)))
  await self.skipWaiting()
}
self.addEventListener('install', event => event.waitUntil(install()))
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(names =>
  Promise.all(names.filter(name => name.startsWith(prefix) && name !== cacheName).map(name => caches.delete(name))))))
self.addEventListener('fetch', event => {
  const request = event.request
  if (request.method !== 'GET' || !files.has(request.url) || request.headers.has('range')) return
  event.respondWith(caches.match(request.url, { cacheName }).then(response => response || fetch(request)))
})
