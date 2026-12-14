#!/usr/bin/env node
/**
 * HU-518 · Métricas DORA + indicadores por componente, desde la API de GitHub (y
 * Cloudflare si hay credenciales). Solo lectura.
 *
 *   GITHUB_TOKEN=… node scripts/dora-metrics.mjs owner/repo [--days 30] [--branch main] [--out <carpeta>]
 *
 * Fuentes:
 *  - Despliegues a producción: deployments de GitHub del entorno `Production`
 *    (los crea Vercel); si no hay, los commits que entraron a `main`.
 *  - Tiempo de entrega: commits de cada despliegue (compare entre despliegues).
 *  - Fallos: estado del deployment, smoke de producción fallido en ese commit o
 *    un «Revert» que lo deshace.
 *  - CI/CD: tasa de éxito y duración de los workflows CI y E2E (bloqueos).
 *  - Deriva: última ejecución programada del workflow Infra.
 *  - CDN (opcional, CLOUDFLARE_ANALYTICS_TOKEN + CLOUDFLARE_CDN_ZONE_ID): proporción
 *    de peticiones servidas desde el caché del borde.
 * Salida: `dora.json` + `dora.md` en `--out` (por defecto, en pantalla).
 */
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { doraReport, markFailures, parseRevert, workflowStats, cacheHitRatio } from './lib/dora.mjs'

const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : def }

async function gh(path, token) {
  const r = await fetch(`https://api.github.com${path}`, { headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' } })
  if (!r.ok) throw new Error(`GitHub ${path} → ${r.status}`)
  return r.json()
}

async function pages(path, token, key, max = 10) {
  const out = []
  for (let p = 1; p <= max; p++) {
    const sep = path.includes('?') ? '&' : '?'
    const d = await gh(`${path}${sep}per_page=100&page=${p}`, token)
    const items = key ? d[key] : d
    out.push(...items)
    if (items.length < 100) break
  }
  return out
}

async function collect(repo, token, days, branch) {
  const since = new Date(Date.now() - days * 86400_000).toISOString()
  // 1) despliegues a producción
  let deploys = []
  const deps = (await pages(`/repos/${repo}/deployments?environment=Production`, token, null, 5).catch(() => [])).filter((x) => x.created_at >= since)
  for (const x of deps) {
    const st = await gh(`/repos/${repo}/deployments/${x.id}/statuses?per_page=1`, token).catch(() => [])
    deploys.push({ sha: x.sha, at: x.created_at, failed: ['failure', 'error'].includes(st[0]?.state) })
  }
  const source = deploys.length ? 'deployments' : 'commits'
  const commits = await pages(`/repos/${repo}/commits?sha=${branch}&since=${since}`, token, null, 5)
  if (!deploys.length) deploys = commits.filter((c) => c.parents?.length > 1).map((c) => ({ sha: c.sha, at: c.commit.committer.date, failed: false }))
  // 2) fallos: smoke y reversiones
  const runs = (w) => pages(`/repos/${repo}/actions/workflows/${w}/runs?created=>=${since.slice(0, 10)}`, token, 'workflow_runs', 3).catch(() => [])
  const [smoke, ci, e2e, infra] = await Promise.all([runs('smoke.yml'), runs('ci.yml'), runs('e2e.yml'), runs('infra.yml')])
  const revertCommits = commits.map((c) => ({ ...parseRevert(c.commit.message), at: c.commit.committer.date })).filter((r) => r.revertsSha !== undefined)
  deploys = markFailures(deploys, { failedSmokeShas: smoke.filter((r) => r.conclusion === 'failure').map((r) => r.head_sha), revertCommits })
  // 3) tiempo de entrega: commits entre despliegues consecutivos
  const sorted = [...deploys].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  const changes = []
  for (let i = 1; i < sorted.length && i <= 60; i++) {
    const cmp = await gh(`/repos/${repo}/compare/${sorted[i - 1].sha}...${sorted[i].sha}`, token).catch(() => null)
    for (const c of cmp?.commits ?? []) changes.push({ sha: c.sha, committedAt: c.commit.author.date, deployedAt: sorted[i].at })
  }
  const wf = (rs) => workflowStats(rs.map((r) => ({ conclusion: r.conclusion, startedAt: r.run_started_at ?? r.created_at, updatedAt: r.updated_at })))
  const lastDrift = infra.find((r) => r.event === 'schedule')
  return {
    repo, branch, since, source,
    dora: doraReport({ deploys, changes, windowDays: days }),
    ci: wf(ci), e2e: wf(e2e),
    drift: lastDrift ? { at: lastDrift.created_at, drift: lastDrift.conclusion === 'failure' } : null,
  }
}

async function cdnHitRatio(days) {
  const token = process.env.CLOUDFLARE_ANALYTICS_TOKEN, zone = process.env.CLOUDFLARE_CDN_ZONE_ID
  if (!token || !zone) return null
  const since = new Date(Date.now() - Math.min(days, 30) * 86400_000).toISOString()
  const query = `query($zone:String!,$since:Time!){viewer{zones(filter:{zoneTag:$zone}){httpRequestsAdaptiveGroups(limit:100,filter:{datetime_geq:$since,requestSource:"eyeball"}){count dimensions{cacheStatus}}}}}`
  const r = await fetch('https://api.cloudflare.com/client/v4/graphql', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ query, variables: { zone, since } }) })
  const d = await r.json().catch(() => null)
  const groups = d?.data?.viewer?.zones?.[0]?.httpRequestsAdaptiveGroups ?? []
  return { hitRatio: cacheHitRatio(groups.map((g) => ({ cacheStatus: g.dimensions.cacheStatus, count: g.count }))), requests: groups.reduce((n, g) => n + g.count, 0) }
}

const pct = (x) => (x == null ? '—' : `${(x * 100).toFixed(1)} %`)
const num = (x, u = '') => (x == null ? '—' : `${Math.round(x * 100) / 100}${u}`)

export function toMarkdown(r) {
  const b = r.dora.bands
  return [
    `# Métricas DORA · ${r.repo} (${r.dora.windowDays} días, fuente: ${r.source})`, '',
    '| Métrica | Valor | Banda |', '|---|---|---|',
    `| Frecuencia de despliegue | ${num(r.dora.deploysPerDay, ' /día')} (${r.dora.deployments} despliegues) | ${b.deploymentFrequency ?? '—'} |`,
    `| Tiempo de entrega (mediana) | ${num(r.dora.leadTimeMedianHours, ' h')} (p90 ${num(r.dora.leadTimeP90Hours, ' h')}) | ${b.leadTime ?? '—'} |`,
    `| Tasa de fallo de cambios | ${pct(r.dora.changeFailureRate)} | ${b.changeFailureRate ?? '—'} |`,
    `| Tiempo de restauración (mediana) | ${num(r.dora.timeToRestoreMedianHours, ' h')} (${r.dora.incidents} incidentes) | ${b.timeToRestore ?? '—'} |`,
    '', '## Indicadores por componente', '',
    `- CI: ${r.ci.runs} ejecuciones · éxito ${pct(r.ci.successRate)} · mediana ${num(r.ci.durationMedianMin, ' min')}`,
    `- E2E (gate de promoción): ${r.e2e.runs} ejecuciones · éxito ${pct(r.e2e.successRate)} · ${r.e2e.blocked} bloqueos · mediana ${num(r.e2e.durationMedianMin, ' min')}`,
    `- Deriva de infraestructura: ${r.drift ? (r.drift.drift ? 'SÍ' : 'no') + ` (${r.drift.at})` : 'sin ejecución programada'}`,
    `- CDN: ${r.cdn ? `${pct(r.cdn.hitRatio)} desde el borde (${r.cdn.requests} peticiones)` : 'sin credenciales de Cloudflare'}`,
    '',
  ].join('\n')
}

async function main() {
  const repo = process.argv[2]
  const token = process.env.GITHUB_TOKEN
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo) || !token) { console.error('Uso: GITHUB_TOKEN=… node scripts/dora-metrics.mjs owner/repo [--days 30] [--branch main] [--out carpeta]'); process.exit(2) }
  const days = Math.max(1, Math.min(365, Number(arg('days', '30')) || 30))
  const report = await collect(repo, token, days, arg('branch', 'main'))
  report.cdn = await cdnHitRatio(days).catch(() => null)
  const md = toMarkdown(report)
  const out = arg('out')
  if (out) { mkdirSync(out, { recursive: true }); writeFileSync(join(out, 'dora.json'), JSON.stringify(report, null, 2)); writeFileSync(join(out, 'dora.md'), md); console.log(`✓ ${join(out, 'dora.md')}`) }
  else console.log(md)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch((e) => { console.error(e.message); process.exit(1) })
