/**
 * HU-141 · clustering de afinidad: determinista, separa grupos claros, rasgos
 * agregados legibles y privacidad (mínimos).
 */
import { kmeans, silhouette, clusterProfiles, featureVectors, MIN_CUSTOMERS, type AffinityProfile } from '../affinity-clusters'

const now = Date.parse('2026-12-05T00:00:00Z')
const day = 86400000
const mk = (id: string, cat: number, orders: number, spend: number, daysAgo: number): AffinityProfile =>
  ({ customerId: id, categories: { [cat]: 3 * orders }, orders, spend, lastOrderAt: new Date(now - daysAgo * day).toISOString() })

const profiles = [
  ...Array.from({ length: 12 }, (_, i) => mk(`cafe-${i}`, 1, 4, 400, 10)),     // frecuentes de Café
  ...Array.from({ length: 10 }, (_, i) => mk(`taza-${i}`, 2, 1, 60, 250)),     // ocasionales de Tazas, inactivos
  ...Array.from({ length: 3 }, (_, i) => mk(`raro-${i}`, 3, 1, 10, 30)),
]
const names = new Map([[1, 'Café'], [2, 'Tazas'], [3, 'Filtros']])

it('k-means determinista y silueta alta en grupos claros', () => {
  const pts = [[0, 0], [0, 0.1], [0.1, 0], [5, 5], [5, 5.1], [5.1, 5]]
  const a = kmeans(pts, 2), b = kmeans(pts, 2)
  expect(a.labels).toEqual(b.labels)
  expect(new Set(a.labels.slice(0, 3)).size).toBe(1)
  expect(a.labels[0]).not.toBe(a.labels[3])
  expect(silhouette(pts, a.labels)).toBeGreaterThan(0.9)
})

it('vectores: proporción por categoría + RFM en [0,1]', () => {
  const { vectors, categoryIds } = featureVectors(profiles, now)
  expect(categoryIds.slice(0, 2)).toEqual([1, 2])
  for (const v of vectors) for (const x of v) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(1) }
})

it('agrupa y describe con rasgos agregados; descarta grupos pequeños', () => {
  const r = clusterProfiles(profiles, names, now)
  expect(r.customers).toBe(25)
  const top = r.clusters.map((c) => c.traits.topCategories[0]?.name)
  expect(top).toEqual(expect.arrayContaining(['Café', 'Tazas']))
  const cafe = r.clusters.find((c) => c.traits.topCategories[0]?.name === 'Café')!
  expect(cafe.size).toBe(12)
  expect(cafe.suggestedName).toBe('Frecuentes · Café')
  expect(cafe.traits).toMatchObject({ avgOrders: 4, avgSpend: 100, medianRecencyDays: 10 })
  const tazas = r.clusters.find((c) => c.traits.topCategories[0]?.name === 'Tazas')!
  expect(tazas.suggestedName).toBe('Ocasionales por reactivar · Tazas')
  for (const c of r.clusters) expect(c.size).toBeGreaterThanOrEqual(5)
  expect(r.clusters.map((c) => c.key)).toEqual(r.clusters.map((_, i) => i))
})

it('con pocos clientes no agrupa', () => {
  expect(clusterProfiles(profiles.slice(0, MIN_CUSTOMERS - 1), names, now).clusters).toEqual([])
})
