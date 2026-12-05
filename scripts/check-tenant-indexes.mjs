#!/usr/bin/env node
/**
 * HU-445 AC-2 · Auditoría estática de índices por `tenant_id`.
 *
 * Recorre las migraciones de tienda (baseline + e17/*) en orden, reconstruye qué
 * tablas tienen columna `tenant_id` y qué índices (incluye PK/UNIQUE) EMPIEZAN por
 * `tenant_id`, y reporta las tablas sin ninguno. En una celda compartida, toda
 * consulta va filtrada por tenant (RLS); sin un índice que empiece por `tenant_id`
 * el planificador recorre filas de todos los comercios.
 *
 * Uso:
 *   node scripts/check-tenant-indexes.mjs            # informe
 *   node scripts/check-tenant-indexes.mjs --strict   # exit 1 si hay faltantes nuevos
 *   node scripts/check-tenant-indexes.mjs --json     # salida para herramientas
 *
 * Trinquete: `scripts/tenant-indexes-baseline.json` lista las tablas aceptadas
 * (pequeñas o 1 fila por tenant). En --strict solo falla una tabla NUEVA sin índice.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const MIG = join(ROOT, 'packages/database/supabase/migrations')
const BASELINE = join(ROOT, 'scripts/tenant-indexes-baseline.json')

export function migrationFiles(dir = MIG) {
  const files = []
  const base = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
  for (const f of base) files.push(join(dir, f))
  const e17 = join(dir, 'e17')
  if (existsSync(e17)) {
    const nat = (a, b) => a.localeCompare(b, undefined, { numeric: true })
    for (const f of readdirSync(e17).filter((x) => x.endsWith('.sql')).sort(nat)) files.push(join(e17, f))
  }
  return files
}

const strip = (sql) => sql.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '')
const name = (raw) => raw.replace(/"/g, '').replace(/^public\./i, '').trim().toLowerCase()

/** Analiza SQL y acumula el estado en `state` (puro: probado en tests). */
export function analyze(sql, state = { tenantTables: new Set(), indexed: new Set(), dropped: new Set() }) {
  const s = strip(sql)
  // CREATE TABLE … ( … )
  const ct = /create\s+table\s+(?:if\s+not\s+exists\s+)?([\w."]+)\s*\(([\s\S]*?)\)\s*;/gi
  for (const m of s.matchAll(ct)) {
    const t = name(m[1]); const body = m[2]
    if (/(^|[\s,(])tenant_id\s+uuid/i.test(body)) state.tenantTables.add(t)
    // `tenant_id uuid primary key` / `unique` en la propia columna
    if (/(^|[\s,(])tenant_id\s+uuid[^,]*\b(primary\s+key|unique)\b/i.test(body)) state.indexed.add(t)
    // PK / UNIQUE en línea que empiecen por tenant_id
    if (/(primary\s+key|unique)\s*\(\s*tenant_id\b/i.test(body)) state.indexed.add(t)
    state.dropped.delete(t)
  }
  // ALTER TABLE … ADD COLUMN tenant_id
  for (const m of s.matchAll(/alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?([\w."]+)([\s\S]*?);/gi)) {
    const t = name(m[1]); const body = m[2]
    if (!t) continue // `alter table public.%I` dentro de format(): lo cubre el análisis de bloques DO
    if (/add\s+column\s+(?:if\s+not\s+exists\s+)?tenant_id\b/i.test(body)) state.tenantTables.add(t)
    if (/(primary\s+key|unique)\s*\(\s*tenant_id\b/i.test(body)) state.indexed.add(t)
  }
  // CREATE [UNIQUE] INDEX … ON tabla [USING x] (tenant_id, …)
  const ci = /create\s+(?:unique\s+)?index\s+(?:concurrently\s+)?(?:if\s+not\s+exists\s+)?[\w."]*\s*on\s+(?:only\s+)?([\w."]+)\s*(?:using\s+\w+\s*)?\(\s*"?tenant_id"?\b/gi
  for (const m of s.matchAll(ci)) state.indexed.add(name(m[1]))
  // Bloques DO con `foreach t in array array['a','b']` que añaden la columna o el
  // índice por format() (p. ej. e17/01): se aplican a cada tabla de la lista.
  for (const m of s.matchAll(/do\s+\$\$([\s\S]*?)end\s*\$\$/gi)) {
    const block = m[1]
    const tables = [...block.matchAll(/array\s*\[([^\]]*)\]/gi)]
      .flatMap((a) => [...a[1].matchAll(/'([\w.]+)'/g)].map((x) => name(x[1])))
    if (!tables.length) continue
    if (/add\s+column\s+(?:if\s+not\s+exists\s+)?tenant_id\b/i.test(block)) tables.forEach((t) => state.tenantTables.add(t))
    if (/index[^;]*on\s+public\.%I\s*\(\s*tenant_id\b/i.test(block)) tables.forEach((t) => state.indexed.add(t))
  }
  for (const m of s.matchAll(/drop\s+table\s+(?:if\s+exists\s+)?([\w."]+)/gi)) {
    const t = name(m[1]); state.tenantTables.delete(t); state.indexed.delete(t); state.dropped.add(t)
  }
  return state
}

export function missingIndexes(state) {
  return [...state.tenantTables].filter((t) => !state.indexed.has(t)).sort()
}

function main() {
  const args = new Set(process.argv.slice(2))
  const state = { tenantTables: new Set(), indexed: new Set(), dropped: new Set() }
  for (const f of migrationFiles()) analyze(readFileSync(f, 'utf8'), state)
  const missing = missingIndexes(state)
  const accepted = existsSync(BASELINE) ? new Set(JSON.parse(readFileSync(BASELINE, 'utf8')).accepted ?? []) : new Set()
  const fresh = missing.filter((t) => !accepted.has(t))
  if (args.has('--json')) {
    console.log(JSON.stringify({ tables: state.tenantTables.size, missing, fresh }, null, 2))
  } else {
    console.log(`Tablas con tenant_id: ${state.tenantTables.size} · sin índice que empiece por tenant_id: ${missing.length}`)
    for (const t of missing) console.log(`  ${accepted.has(t) ? '·' : '✗'} ${t}${accepted.has(t) ? ' (aceptada en baseline)' : ''}`)
  }
  if (args.has('--strict') && fresh.length) {
    console.error(`\n✗ ${fresh.length} tabla(s) nueva(s) con tenant_id sin índice que empiece por tenant_id. Agrega el índice en la migración o justifícala en scripts/tenant-indexes-baseline.json.`)
    process.exit(1)
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main()
