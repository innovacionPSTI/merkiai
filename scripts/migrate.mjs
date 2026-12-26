#!/usr/bin/env node
/**
 * Runner de migraciones de Merkiai (HU-363 · F1).
 *
 * Aplica SOLO lo pendiente y lo registra en `public.schema_migrations` de cada
 * base, con un bloqueo para que dos ejecuciones no choquen. Las migraciones son
 * aditivas e idempotentes: en una base que ya estaba al día (aplicada a mano),
 * la primera ejecución las repasa todas sin efecto y desde ahí solo corre lo nuevo.
 *
 * Planos:
 *   store     → migrations/01_schema.sql, migrations/upgrade.sql, migrations/e17/*.sql   (DATABASE_URL)
 *   platform  → platform/*.sql                                                           (PLATFORM_DATABASE_URL; default = DATABASE_URL)
 *
 * Uso:
 *   node scripts/migrate.mjs --plane store|platform|all [--plan | --apply] [--seeds] [--reapply-changed]
 *
 *   --plan             (default) solo muestra pendientes y modificadas; no toca la base.
 *   --apply            aplica lo pendiente.
 *   --seeds            (solo store, NO producción) corre los seeds base tras migrar.
 *   --reapply-changed  re-aplica archivos que cambiaron después de registrarse
 *                      (por defecto se aborta: un archivo aplicado no debe editarse).
 *
 * HU-200 AC-5 · Migraciones multi-destino: DEDICATED_DATABASE_URLS (lista separada por
 * comas o saltos de línea) aplica el plano de tienda también a cada BD dedicada, con
 * su propio registro y bloqueo. Los DSN se muestran sin credenciales.
 *
 * MIGRATE_ENV=production bloquea --seeds. Requiere `psql` en el PATH.
 */
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync, appendFileSync, mkdtempSync, rmSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { computePlan, buildApplyScript, LIST_APPLIED_SQL, parseApplied, summaryMarkdown, parseTargetList } from './lib/migrate-core.mjs'
import { maskDsn } from './lib/promote-core.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SUPA = join(ROOT, 'packages/database/supabase')

const args = new Set(process.argv.slice(2))
const argValue = (name, def) => {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : def
}
const planeArg = argValue('--plane', 'all')
const apply = args.has('--apply')
const seeds = args.has('--seeds')
const reapplyChanged = args.has('--reapply-changed')
const isProd = process.env.MIGRATE_ENV === 'production'

if (!['store', 'platform', 'all'].includes(planeArg)) fail(`--plane inválido: ${planeArg}`)
if (seeds && isProd) fail('--seeds no está permitido en producción (los seeds son datos de demo).')

function fail(msg) {
  console.error(`✗ ${msg}`)
  process.exit(1)
}

const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex').slice(0, 16)
const sqlFiles = (dir) => readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()

function filesFor(plane) {
  if (plane === 'store') {
    const base = ['01_schema.sql', 'upgrade.sql'].map((f) => ({ file: f, path: join(SUPA, 'migrations', f) }))
    const e17 = sqlFiles(join(SUPA, 'migrations/e17')).map((f) => ({ file: `e17/${f}`, path: join(SUPA, 'migrations/e17', f) }))
    return [...base, ...e17].map((x) => ({ plane, ...x, checksum: sha(x.path) }))
  }
  return sqlFiles(join(SUPA, 'platform')).map((f) => ({ plane, file: f, path: join(SUPA, 'platform', f), checksum: sha(join(SUPA, 'platform', f)) }))
}

function psql(url, extra, input) {
  const r = spawnSync('psql', [url, '-X', '-v', 'ON_ERROR_STOP=1', ...extra], { input, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (r.error) fail(`no se pudo ejecutar psql: ${r.error.message}`)
  return r
}

function listApplied(url) {
  const r = psql(url, ['-At', '-c', LIST_APPLIED_SQL])
  if (r.status !== 0) fail(`no se pudo leer el registro de migraciones:\n${r.stderr}`)
  return parseApplied(r.stdout)
}

function summary(md) {
  process.stdout.write('\n' + md)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n')
}

function run(plane, url, suffix = '') {
  const label = (plane === 'store' ? 'tienda' : 'plataforma') + suffix
  const files = filesFor(plane)
  const plan = computePlan(files, listApplied(url).filter((r) => r.plane === plane))

  if (!apply) {
    summary(summaryMarkdown(`${label} (plan)`, plan))
    return plan
  }
  if (plan.changed.length && !reapplyChanged) {
    summary(summaryMarkdown(`${label} (abortado)`, plan))
    fail(`${plan.changed.length} archivo(s) cambiaron después de aplicarse. Revisa el cambio; si es intencional (son idempotentes), vuelve a correr con --reapply-changed.`)
  }
  const toApply = [...plan.pending, ...(reapplyChanged ? plan.changed : [])].sort((a, b) => files.indexOf(a) - files.indexOf(b))
  if (toApply.length === 0) {
    summary(summaryMarkdown(`${label} (al día)`, plan, true))
    return plan
  }
  const dir = mkdtempSync(join(tmpdir(), 'merkiai-migrate-'))
  const script = join(dir, 'apply.sql')
  try {
    writeFileSync(script, buildApplyScript(toApply))
    const r = spawnSync('psql', [url, '-X', '-q', '-f', script], { stdio: 'inherit' })
    if (r.status !== 0) fail(`falló la migración del plano ${label} (lo aplicado antes del error quedó registrado).`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  summary(summaryMarkdown(`${label} (aplicado)`, { ...plan, pending: toApply, changed: reapplyChanged ? [] : plan.changed }, true))
  return plan
}

function runSeeds(url) {
  for (const f of ['01_config.sql', '02_content.sql']) {
    console.log(`→ seed ${f}`)
    const r = spawnSync('psql', [url, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', join(SUPA, 'seeds', f)], { stdio: 'inherit' })
    if (r.status !== 0) fail(`falló el seed ${f}`)
  }
}

const storeUrl = process.env.DATABASE_URL
const platformUrl = process.env.PLATFORM_DATABASE_URL || storeUrl

if (planeArg !== 'store') {
  if (!platformUrl) fail('Define PLATFORM_DATABASE_URL (o DATABASE_URL si es single-DB).')
  run('platform', platformUrl)
}
if (planeArg !== 'platform') {
  if (!storeUrl) fail('Define DATABASE_URL (Postgres del plano de tienda).')
  run('store', storeUrl)
  if (apply && seeds) runSeeds(storeUrl)
  // HU-200 AC-5 · mismo esquema en cada BD dedicada (sin seeds: son tiendas reales).
  for (const url of parseTargetList(process.env.DEDICATED_DATABASE_URLS)) {
    if (url === storeUrl) continue
    run('store', url, ` · dedicada ${maskDsn(url)}`)
  }
}
console.log(apply ? '✓ Migraciones aplicadas.' : '✓ Plan listo (sin cambios en la base). Usa --apply para aplicar.')
