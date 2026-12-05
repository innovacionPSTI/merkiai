/**
 * HU-445 · Prueba de carga de la celda compartida (k6).
 *
 * Simula compradores navegando varias tiendas de la MISMA celda a la vez. Cada
 * iteración elige una tienda al azar y ejecuta una acción con la mezcla de
 * tráfico típica del storefront. Solo lectura: no crea pedidos ni sesiones.
 *
 * Uso (NUNCA contra producción):
 *   k6 run -e STORES="t1.staging.example.com,t2.staging.example.com" loadtest/k6/celda-compartida.js
 *   k6 run -e STORES=... -e VUS=200 -e DURATION=10m -e SCHEME=https loadtest/k6/celda-compartida.js
 *
 * Variables:
 *   STORES     hosts de las tiendas sembradas, separados por coma (obligatorio)
 *   VUS        usuarios virtuales en la meseta (default 50)
 *   RAMP       duración de la rampa de subida (default 2m)
 *   DURATION   duración de la meseta (default 5m)
 *   SCHEME     http | https (default https)
 *   P95_MS     umbral de p95 en ms (default 500, AC-1)
 */
import http from 'k6/http'
import { check, sleep } from 'k6'
import { Trend } from 'k6/metrics'

const STORES = (__ENV.STORES || '').split(',').map((s) => s.trim()).filter(Boolean)
const SCHEME = __ENV.SCHEME || 'https'
const VUS = Number(__ENV.VUS || 50)
const P95 = Number(__ENV.P95_MS || 500)

if (!STORES.length) throw new Error('Define STORES con los hosts de las tiendas de prueba')
if (STORES.some((h) => /prod|www\./i.test(h)) && !__ENV.I_KNOW_THIS_IS_NOT_PROD) {
  throw new Error('Un host parece de producción. Esta prueba es solo para staging.')
}

const byAction = {
  home: new Trend('t_home', true),
  shop: new Trend('t_shop', true),
  pdp: new Trend('t_pdp', true),
  search: new Trend('t_search', true),
  reprice: new Trend('t_reprice', true),
}

export const options = {
  scenarios: {
    navegacion: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: __ENV.RAMP || '2m', target: VUS },
        { duration: __ENV.DURATION || '5m', target: VUS },
        { duration: '1m', target: 0 },
      ],
      gracefulRampDown: '30s',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: [`p(95)<${P95}`],
    t_pdp: [`p(95)<${P95}`],
    t_search: [`p(95)<${P95}`],
  },
  summaryTrendStats: ['avg', 'p(50)', 'p(90)', 'p(95)', 'p(99)', 'max'],
}

const base = (host) => `${SCHEME}://${host}`

/** Descubre productos por tienda desde su sitemap (una vez, en setup). */
export function setup() {
  const catalog = {}
  for (const host of STORES) {
    const res = http.get(`${base(host)}/sitemap.xml`, { tags: { action: 'setup' } })
    const urls = (res.body || '').match(/<loc>([^<]+)<\/loc>/g) || []
    const products = urls
      .map((l) => l.replace(/<\/?loc>/g, ''))
      .filter((u) => /\/shop\/[^/]+$/.test(u))
      .map((u) => new URL(u).pathname)
    catalog[host] = products.slice(0, 200)
  }
  return { catalog }
}

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)]
const TERMS = ['cami', 'taza', 'cafe', 'bolso', 'curso', 'kit', 'regalo', 'neg']

export default function (data) {
  const host = pick(STORES)
  const tags = { store: host }
  const products = data.catalog[host] || []
  const r = Math.random()
  let res

  if (r < 0.35) {
    res = http.get(`${base(host)}/`, { tags: { ...tags, action: 'home' } })
    byAction.home.add(res.timings.duration, tags)
  } else if (r < 0.55) {
    const page = 1 + Math.floor(Math.random() * 3)
    res = http.get(`${base(host)}/shop?page=${page}`, { tags: { ...tags, action: 'shop' } })
    byAction.shop.add(res.timings.duration, tags)
  } else if (r < 0.80 && products.length) {
    res = http.get(`${base(host)}${pick(products)}`, { tags: { ...tags, action: 'pdp' } })
    byAction.pdp.add(res.timings.duration, tags)
  } else if (r < 0.93) {
    res = http.get(`${base(host)}/api/search/suggest?q=${pick(TERMS)}&limit=6`, { tags: { ...tags, action: 'search' } })
    byAction.search.add(res.timings.duration, tags)
  } else {
    res = http.post(`${base(host)}/api/cart/reprice`, JSON.stringify({ variantIds: [] }), {
      headers: { 'content-type': 'application/json' },
      tags: { ...tags, action: 'reprice' },
    })
    byAction.reprice.add(res.timings.duration, tags)
  }

  check(res, { 'status < 400': (x) => x && x.status < 400 })
  sleep(1 + Math.random() * 2) // tiempo de lectura del comprador
}
