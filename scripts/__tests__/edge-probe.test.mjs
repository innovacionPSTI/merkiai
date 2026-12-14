import { test } from 'node:test'
import assert from 'node:assert/strict'
import { probe } from '../edge-probe.mjs'
import { toMarkdown } from '../dora-metrics.mjs'

test('la sonda cuenta estados de caché y lee las cabeceras del origen', async () => {
  let i = 0
  const fake = async () => new Response('ok', { status: 200, headers: { 'cf-cache-status': i++ === 0 ? 'MISS' : 'HIT', 'cdn-cache-control': 'public, max-age=60' } })
  const r = await probe('https://t.example/', 4, fake)
  assert.deepEqual(r.cache, { MISS: 1, HIT: 3 })
  assert.equal(r.samples, 4)
  assert.equal(r.headers.cdnCacheControl, 'public, max-age=60')
})

test('el informe DORA en Markdown muestra métricas y bandas', () => {
  const md = toMarkdown({ repo: 'o/r', source: 'commits', dora: { windowDays: 30, deployments: 10, deploysPerDay: 1 / 3, leadTimeMedianHours: 5, leadTimeP90Hours: 20, changeFailureRate: 0.1, timeToRestoreMedianHours: 2, incidents: 1, bands: { deploymentFrequency: 'high', leadTime: 'elite', changeFailureRate: 'high', timeToRestore: 'high' } }, ci: { runs: 5, successRate: 1, durationMedianMin: 4 }, e2e: { runs: 3, successRate: 2 / 3, blocked: 1, durationMedianMin: 9 }, drift: null, cdn: null })
  assert.match(md, /Frecuencia de despliegue \| 0.33 \/día \(10 despliegues\) \| high/)
  assert.match(md, /1 bloqueos/)
})
