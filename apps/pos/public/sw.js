/* E25 · Service worker de la caja (ADR-015 §2.2, §2.11).
 * - La interfaz se sirve desde caché (funciona sin conexión).
 * - Las APIs (/api/*) nunca se cachean: la cola de la caja reintenta.
 * - Una versión nueva se instala en segundo plano y solo se activa cuando la caja
 *   lo pide (al cerrar caja o con autorización), nunca en plena sesión.
 */
const VERSION = 'pos-v1.0.0'
const SHELL = ['/', '/kds', '/manifest.webmanifest', '/icon.svg']

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()))
})

self.addEventListener('message', (event) => {
  if (event.data === 'activate-update') self.skipWaiting()
})

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return
  // Navegación y estáticos: red primero (para tener lo último) y caché si no hay red.
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res.ok && (url.pathname.startsWith('/_next/static/') || SHELL.includes(url.pathname))) {
          const copy = res.clone()
          caches.open(VERSION).then((c) => c.put(event.request, copy))
        }
        return res
      })
      .catch(() => caches.match(event.request).then((hit) => hit || caches.match('/'))),
  )
})
