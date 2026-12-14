/**
 * HU-518 · Cálculo PURO de las métricas DORA y de los indicadores por componente.
 * Sin red: recibe listas ya obtenidas (GitHub, Cloudflare, sondas) y devuelve números.
 *
 *   deploys:   [{ sha, at, failed }]               (despliegues a producción, ordenables)
 *   changes:   [{ sha, committedAt, deployedAt }]  (cada commit y el despliegue que lo llevó)
 */

const HOUR = 3_600_000
const DAY = 24 * HOUR

export function median(xs) {
  const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b)
  if (!v.length) return null
  const m = Math.floor(v.length / 2)
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2
}

export function percentile(xs, p) {
  const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b)
  if (!v.length) return null
  return v[Math.min(v.length - 1, Math.max(0, Math.ceil(p * v.length) - 1))]
}

/** Despliegues por día en la ventana. */
export function deploymentFrequency(deploys, windowDays) {
  if (!(windowDays > 0)) return null
  return deploys.length / windowDays
}

/** Tiempo de entrega (horas): commit → producción. Mediana y p90. */
export function leadTimeHours(changes) {
  const h = changes.map((c) => (Date.parse(c.deployedAt) - Date.parse(c.committedAt)) / HOUR).filter((x) => x >= 0)
  return { count: h.length, median: median(h), p90: percentile(h, 0.9) }
}

/** Tasa de fallo de cambios: despliegues que fallaron o hubo que revertir. */
export function changeFailureRate(deploys) {
  if (!deploys.length) return null
  return deploys.filter((d) => d.failed).length / deploys.length
}

/** Tiempo de restauración (horas): de un despliegue fallido al siguiente sano. */
export function timeToRestoreHours(deploys) {
  const s = [...deploys].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  const out = []
  for (let i = 0; i < s.length; i++) {
    if (!s[i].failed || (i > 0 && s[i - 1].failed)) continue
    const ok = s.slice(i + 1).find((d) => !d.failed)
    if (ok) out.push((Date.parse(ok.at) - Date.parse(s[i].at)) / HOUR)
  }
  return { incidents: out.length, median: median(out), p90: percentile(out, 0.9) }
}

/** Marca como fallido un despliegue si su smoke falló o se revirtió en las 24 h siguientes. */
export function markFailures(deploys, { failedSmokeShas = [], revertCommits = [] } = {}) {
  const smoke = new Set(failedSmokeShas)
  return deploys.map((d) => {
    const reverted = revertCommits.some((r) => r.revertsSha && (d.sha.startsWith(r.revertsSha) || r.revertsSha.startsWith(d.sha)))
    return { ...d, failed: !!d.failed || smoke.has(d.sha) || reverted }
  })
}

/** Commit de reversión (`Revert "…"` + `This reverts commit <sha>`). */
export function parseRevert(message) {
  const m = /This reverts commit ([0-9a-f]{7,40})/i.exec(message ?? '')
  return /^Revert\b/i.test(message ?? '') ? { revertsSha: m?.[1] ?? null } : null
}

/** Banda DORA (Accelerate State of DevOps) de cada métrica. */
export function doraBands(m) {
  const f = m.deploysPerDay
  const freq = f == null ? null : f >= 1 ? 'elite' : f >= 1 / 7 ? 'high' : f >= 1 / 30 ? 'medium' : 'low'
  const lt = m.leadTimeMedianHours
  const lead = lt == null ? null : lt < 24 ? 'elite' : lt < 24 * 7 ? 'high' : lt < 24 * 30 ? 'medium' : 'low'
  const c = m.changeFailureRate
  const cfr = c == null ? null : c <= 0.05 ? 'elite' : c <= 0.1 ? 'high' : c <= 0.15 ? 'medium' : 'low'
  const r = m.timeToRestoreMedianHours
  const mttr = r == null ? null : r < 1 ? 'elite' : r < 24 ? 'high' : r < 24 * 7 ? 'medium' : 'low'
  return { deploymentFrequency: freq, leadTime: lead, changeFailureRate: cfr, timeToRestore: mttr }
}

/** Indicador CI/CD: tasa de éxito y duración de un workflow (p. ej. E2E). */
export function workflowStats(runs) {
  const done = runs.filter((r) => r.conclusion)
  const ok = done.filter((r) => r.conclusion === 'success').length
  const mins = done.map((r) => (Date.parse(r.updatedAt) - Date.parse(r.startedAt)) / 60_000).filter((x) => x >= 0)
  return { runs: done.length, successRate: done.length ? ok / done.length : null, blocked: done.filter((r) => r.conclusion === 'failure').length, durationMedianMin: median(mins) }
}

/** Indicador CDN: proporción de peticiones servidas desde el borde. */
export function cacheHitRatio(groups) {
  const HIT = new Set(['hit', 'stale', 'updating', 'revalidated'])
  let hit = 0, total = 0
  for (const g of groups) { total += g.count; if (HIT.has(String(g.cacheStatus).toLowerCase())) hit += g.count }
  return total ? hit / total : null
}

/** Indicador de latencia de una sonda (ms). */
export function latencyStats(samplesMs) {
  return { samples: samplesMs.length, p50: percentile(samplesMs, 0.5), p95: percentile(samplesMs, 0.95) }
}

/** Reúne todo en un informe. */
export function doraReport({ deploys, changes, windowDays }) {
  const lt = leadTimeHours(changes)
  const ttr = timeToRestoreHours(deploys)
  const m = {
    windowDays, deployments: deploys.length,
    deploysPerDay: deploymentFrequency(deploys, windowDays),
    leadTimeMedianHours: lt.median, leadTimeP90Hours: lt.p90,
    changeFailureRate: changeFailureRate(deploys),
    timeToRestoreMedianHours: ttr.median, incidents: ttr.incidents,
  }
  return { ...m, bands: doraBands(m) }
}
