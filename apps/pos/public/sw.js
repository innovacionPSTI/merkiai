/* E25 · Service worker de la caja (ADR-015 §2.2, §2.11).
 * - La interfaz completa se guarda AL INSTALAR (HTML + todos los archivos de
 *   /_next/static que referencia), así la caja abre sin conexión desde el primer
 *   arranque tras instalarla.
 * - Las APIs (/api/*) nunca se guardan: la cola de la caja reintenta.
 * - Una versión nueva se instala en segundo plano y solo se activa cuando la caja
 *   lo pide (al cerrar caja o desde Ajustes sin caja abierta), nunca en plena venta.
 * La versión viene en la URL de registro (/sw.js?v=1.1.0).
 */
const VERSION = `pos-${new URL(self.location.href).searchParams.get('v') || 'dev'}`
// HU-513 · /display (pantalla del cliente) también abre sin conexión.
const PAGES = ['/', '/kds', '/display']
const SHELL = [...PAGES, '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png', '/apple-touch-icon.png']
const ASSET_RE = /\/_next\/static\/[^"'\s)]+/g

async function precacheAll() {
  const cache = await caches.open(VERSION)
  const assets = new Set()
  for (const page of PAGES) {
    try {
      const res = await fetch(page, { cache: 'no-store' })
      if (!res.ok) continue
      const html = await res.clone().text()
      await cache.put(page, res)
      for (const m of html.match(ASSET_RE) || []) assets.add(m.replace(/&amp;/g, '&'))
    } catch { /* sin red: se reintenta en el próximo arranque */ }
  }
  await Promise.allSettled(SHELL.filter((u) => !PAGES.includes(u)).map((u) => cache.add(u)))
  await Promise.allSettled([...assets].map((u) => cache.add(u)))
}

self.addEventListener('install', (event) => {
  event.waitUntil(precacheAll())
})

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('pos-') && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()))
})

self.addEventListener('message', (event) => {
  if (event.data === 'activate-update') self.skipWaiting()
  // La app reporta los archivos que cargó (incluidos los que se piden bajo demanda).
  if (event.data && event.data.type === 'precache' && Array.isArray(event.data.urls)) {
    event.waitUntil(caches.open(VERSION).then((c) => Promise.allSettled(event.data.urls.filter((u) => typeof u === 'string' && u.startsWith('/_next/static/')).map((u) => c.match(u).then((hit) => hit || c.add(u))))))
  }
})

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return
  // Archivos con hash: inmutables → primero la caché.
  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(caches.match(event.request).then((hit) => hit || fetch(event.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(event.request, copy)) }
      return res
    })))
    return
  }
  // Páginas y demás: red primero (lo último) y caché si no hay red.
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res.ok && (SHELL.includes(url.pathname) || event.request.mode === 'navigate')) {
          const copy = res.clone()
          caches.open(VERSION).then((c) => c.put(url.pathname, copy))
        }
        return res
      })
      .catch(() => caches.match(url.pathname).then((hit) => hit || (event.request.mode === 'navigate' ? caches.match(PAGES.find((p) => p !== '/' && url.pathname.startsWith(p)) ?? '/') : undefined)).then((r) => r || Response.error())),
  )
})
