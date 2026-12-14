#!/usr/bin/env node
/**
 * HU-518 · Sonda de latencia y caché del storefront (línea base y comparación).
 * Pide N veces cada URL y mide el tiempo hasta la primera respuesta (TTFB
 * aproximado), el estado del caché de Cloudflare (`cf-cache-status`) y las
 * cabeceras de caché que emite el origen (`CDN-Cache-Control`). Solo GET.
 *
 *   node scripts/edge-probe.mjs https://tienda.merkiai.com/ https://tienda.merkiai.com/robots.txt [--n 20] [--out carpeta]
 */
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { latencyStats } from './lib/dora.mjs'

export async function probe(url, n, fetchImpl = fetch) {
  const samples = [], cache = {}
  let headers = null
  for (let i = 0; i < n; i++) {
    const t0 = performance.now()
    const r = await fetchImpl(url, { redirect: 'manual', headers: { 'user-agent': 'merkiai-edge-probe/1' } })
    samples.push(performance.now() - t0)
    await r.arrayBuffer().catch(() => null)
    const st = r.headers.get('cf-cache-status') ?? 'none'
    cache[st] = (cache[st] ?? 0) + 1
    headers ??= { status: r.status, cdnCacheControl: r.headers.get('cdn-cache-control'), cacheControl: r.headers.get('cache-control'), cacheTag: r.headers.get('cache-tag') }
  }
  return { url, ...latencyStats(samples.map((x) => Math.round(x * 10) / 10)), cache, headers }
}

async function main() {
  const urls = process.argv.slice(2).filter((a) => /^https?:\/\//.test(a))
  const iN = process.argv.indexOf('--n'); const n = Math.max(1, Math.min(200, Number(iN > 0 ? process.argv[iN + 1] : 10) || 10))
  if (!urls.length) { console.error('Uso: node scripts/edge-probe.mjs <url> [<url>…] [--n 10] [--out carpeta]'); process.exit(2) }
  const results = []
  for (const u of urls) results.push(await probe(u, n))
  const iO = process.argv.indexOf('--out')
  const md = ['| URL | p50 ms | p95 ms | Caché borde | CDN-Cache-Control |', '|---|---|---|---|---|', ...results.map((r) => `| ${r.url} | ${r.p50} | ${r.p95} | ${Object.entries(r.cache).map(([k, v]) => `${k}:${v}`).join(' ')} | ${r.headers?.cdnCacheControl ?? '—'} |`)].join('\n')
  if (iO > 0) { const out = process.argv[iO + 1]; mkdirSync(out, { recursive: true }); writeFileSync(join(out, 'edge-probe.json'), JSON.stringify(results, null, 2)); writeFileSync(join(out, 'edge-probe.md'), md + '\n') }
  console.log(md)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch((e) => { console.error(e.message); process.exit(1) })
