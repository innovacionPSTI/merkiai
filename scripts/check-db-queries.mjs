#!/usr/bin/env node
/**
 * HU-439 · Guard "consultas solo en packages/database".
 *
 * Las apps (web, admin, console) no arman consultas: llaman funciones con nombre
 * de negocio de `packages/database` (que reciben `db` por parámetro). Así cambiar
 * proveedor, celda o *query builder* se hace en un solo paquete (ADR-008).
 *
 * Trinquete: `scripts/db-queries-baseline.json` guarda, por archivo, cuántas
 * consultas (`.from(` / `.rpc(`) quedan por migrar. El guard falla si:
 *   - un archivo que no está en la línea base tiene consultas (consulta nueva);
 *   - un archivo tiene MÁS consultas que su línea base;
 *   - un archivo tiene MENOS (hay que bajar la línea base: `--update`), para que
 *     el trinquete nunca se afloje.
 * Al cerrar HU-439 la línea base queda vacía (AC-3).
 *
 * Uso: `node scripts/check-db-queries.mjs` (CI) · `--update` (regenera la línea base).
 */
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const APPS = ['apps/web/src', 'apps/admin/src', 'apps/console/src']
const BASELINE = join(ROOT, 'scripts/db-queries-baseline.json')
// `.from(`/`.rpc(` que NO son consultas (constructores de JS).
const NOT_DB = /\b(Array|Buffer|Uint8Array|Int8Array|Uint16Array|Int16Array|Uint32Array|Int32Array|Float32Array|Float64Array|Set|Map|Object|Promise)\s*\.\s*from\(/g
const QUERY = /\.\s*(from|rpc)\(/g

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) {
      if (name === 'node_modules' || name === '__tests__' || name === '.next') continue
      walk(p, out)
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) {
      out.push(p)
    }
  }
  return out
}

export function countQueries(src) {
  const clean = src.replace(NOT_DB, '')
  return (clean.match(QUERY) ?? []).length
}

const current = {}
for (const base of APPS) {
  for (const file of walk(join(ROOT, base))) {
    const n = countQueries(readFileSync(file, 'utf8'))
    if (n > 0) current[relative(ROOT, file).split('\\').join('/')] = n
  }
}
const total = Object.values(current).reduce((a, b) => a + b, 0)

if (process.argv.includes('--update')) {
  const sorted = Object.fromEntries(Object.entries(current).sort(([a], [b]) => a.localeCompare(b)))
  writeFileSync(BASELINE, JSON.stringify(sorted, null, 2) + '\n')
  console.log(`✓ Línea base actualizada: ${total} consultas en ${Object.keys(sorted).length} archivos`)
  process.exit(0)
}

const baseline = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : {}
const errors = []
for (const [file, n] of Object.entries(current)) {
  const allowed = baseline[file] ?? 0
  if (n > allowed) {
    errors.push(`${file}: ${n} consultas (permitidas ${allowed}). Muévelas a una función de packages/database.`)
  }
}
for (const [file, allowed] of Object.entries(baseline)) {
  const n = current[file] ?? 0
  if (n < allowed) errors.push(`${file}: bajó a ${n} (línea base ${allowed}). Ejecuta \`pnpm db:queries:update\` para apretar el trinquete.`)
}

if (errors.length) {
  console.error('✗ Guard de consultas (HU-439):\n  ' + errors.join('\n  '))
  process.exit(1)
}
const pending = Object.values(baseline).reduce((a, b) => a + b, 0)
console.log(`✓ Guard de consultas (HU-439): sin consultas nuevas en apps · pendientes por migrar: ${pending} en ${Object.keys(baseline).length} archivos`)
