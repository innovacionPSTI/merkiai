#!/usr/bin/env node
/**
 * HU-520 · Prueba de envenenamiento de caché (cache-key injection) contra STAGING.
 *
 * Para cada URL y cada cabecera/variante "fuera de la llave":
 *   1. Pide la URL con un parámetro único (`?cb=<aleatorio>`, no toca la caché real)
 *      y la cabecera con un valor canario (`<canario>.invalid`).
 *   2. Pide la MISMA URL sin la cabecera.
 *   3. Falla si la segunda respuesta contiene el canario (la caché guardó una
 *      respuesta armada con una entrada que no está en la llave) o si la primera
 *      fue guardada (`cf-cache-status: HIT` en la segunda) habiendo traído la
 *      cabecera sospechosa.
 * Además revisa redirección HTTP→HTTPS y HSTS.
 *
 * Uso:
 *   node scripts/cache-poisoning-probe.mjs https://tienda-a.staging.merkiai.com [https://tienda-b.staging…]
 *     [--paths /robots.txt,/sitemap.xml,/api/locales,/api/search/suggest?q=a,/]
 *     [--cross https://tienda-b.staging.merkiai.com]   # intenta servir la tienda B bajo la llave de A
 *     [--allow-prod]                                    # solo si sabes lo que haces
 *
 * No corre contra hosts que no parezcan de prueba (staging/test/dev/qa/preview/localhost)
 * salvo con --allow-prod. Sale con 1 si encuentra algo.
 */
import { randomBytes } from 'node:crypto'

const args = process.argv.slice(2)
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null }
const targets = args.filter((a, i) => /^https?:\/\//.test(a) && args[i - 1] !== '--cross')
const paths = (flag('--paths') ?? '/robots.txt,/sitemap.xml,/api/locales,/api/search/suggest?q=a,/').split(',')
const cross = flag('--cross')
const allowProd = args.includes('--allow-prod')

/** Cabeceras que NO forman parte de la llave de Cloudflare y que una app podría reflejar. */
export const UNKEYED_HEADERS = [
  'x-forwarded-host', 'x-host', 'x-forwarded-server', 'x-original-host', 'forwarded',
  'x-forwarded-proto', 'x-forwarded-scheme', 'x-forwarded-port', 'x-original-url', 'x-rewrite-url',
  'x-http-method-override', 'accept-language', 'cookie', 'x-forwarded-prefix',
]

const TEST_HOST = /(^|[.-])(staging|stage|test|dev|qa|preview|sandbox)([.-]|$)|^localhost$|\.localhost$|^127\.0\.0\.1$/

export function headerValue(name, canary) {
  if (name === 'forwarded') return `host=${canary}.invalid;proto=http`
  if (name === 'x-forwarded-proto' || name === 'x-forwarded-scheme') return 'http'
  if (name === 'x-forwarded-port') return '1337'
  if (name === 'x-original-url' || name === 'x-rewrite-url') return `/${canary}`
  if (name === 'x-http-method-override') return 'POST'
  if (name === 'accept-language') return `zz-${canary.slice(0, 2)}`
  if (name === 'cookie') return `merkiai_locale=${canary}`
  return `${canary}.invalid`
}

const withCb = (url) => { const u = new URL(url); u.searchParams.set('cb', randomBytes(6).toString('hex')); return u.toString() }

async function get(url, headers = {}) {
  const r = await fetch(url, { headers: { 'user-agent': 'merkiai-cache-probe/1', ...headers }, redirect: 'manual' })
  const body = r.status < 300 ? await r.text().catch(() => '') : ''
  return { status: r.status, body, h: r.headers }
}

async function main() {
  if (!targets.length) { console.log('Uso: node scripts/cache-poisoning-probe.mjs <https://tienda.staging…> [--paths …] [--cross …]'); process.exit(2) }
  const problems = []
  for (const base of targets) {
    const host = new URL(base).hostname
    if (!allowProd && !TEST_HOST.test(host)) { console.log(`⏭  ${host} no parece de prueba; usa --allow-prod para forzar.`); continue }
    console.log(`\n▶ ${base}`)

    // HTTPS: redirección y HSTS
    const plain = await fetch(base.replace(/^https:/, 'http:'), { redirect: 'manual' }).catch(() => null)
    if (plain && !(plain.status >= 300 && plain.status < 400 && /^https:/.test(plain.headers.get('location') ?? ''))) problems.push(`${host}: HTTP no redirige a HTTPS (estado ${plain.status})`)
    const home = await get(base)
    if (!/max-age=\d{7,}/.test(home.h.get('strict-transport-security') ?? '')) problems.push(`${host}: falta HSTS de larga duración`)

    for (const p of paths) {
      for (const name of UNKEYED_HEADERS) {
        const canary = `cp${randomBytes(5).toString('hex')}`
        const url = withCb(new URL(p, base).toString())
        const a = await get(url, { [name]: headerValue(name, canary) })
        const b = await get(url)
        const status = (b.h.get('cf-cache-status') ?? '').toUpperCase()
        if (b.body.includes(canary)) problems.push(`${host}${p}: la caché sirvió una respuesta envenenada vía ${name}`)
        else if (status === 'HIT' && a.body.includes(canary)) problems.push(`${host}${p}: ${name} se refleja y la respuesta quedó en caché`)
        else if (a.body.includes(canary)) console.log(`  ⚠ ${p}: ${name} se refleja en la respuesta (no quedó en caché: ${status || 'sin cf-cache-status'})`)
      }
      // Variantes de ruta que no deben producir otra copia con contenido distinto
      for (const v of [p.toUpperCase(), p.replace(/\//g, '%2F').replace(/^%2F/, '/'), `${p}${p.includes('?') ? '&' : '?'}cb=1;x=1`]) {
        if (v === p) continue
        const r = await get(withCb(new URL(v, base).toString()))
        if ((r.h.get('cdn-cache-control') ?? '').startsWith('public') && r.status !== 200) problems.push(`${host}${v}: respuesta no-200 marcada como cacheable`)
      }
    }

    if (cross) {
      const other = new URL(cross).hostname
      for (const p of paths) {
        const url = withCb(new URL(p, base).toString())
        await get(url, { 'x-forwarded-host': other, forwarded: `host=${other}` })
        const b = await get(url)
        if (b.body.includes(other) && !home.body.includes(other)) problems.push(`${host}${p}: se sirvió contenido de ${other} bajo la llave de ${host}`)
      }
    }
  }
  console.log('')
  if (problems.length) { for (const x of problems) console.log(`✗ ${x}`); process.exit(1) }
  console.log('✓ Sin envenenamiento de caché detectado en las rutas probadas.')
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())
if (isMain) main().catch((e) => { console.error(e); process.exit(2) })
