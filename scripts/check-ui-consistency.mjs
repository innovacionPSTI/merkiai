#!/usr/bin/env node
/**
 * E29 · HU-532 AC-2 · Guard de consistencia visual del panel y la consola (ratchet).
 *
 * Cuenta por archivo:
 *   - loose-primary-button  <button> o <Link>/<a> con un estilo primario armado a mano
 *                           (`bg-brand-primary` + `rounded-full`/`rounded-xl`) en vez de
 *                           `Button`/`buttonClass` de @merkiai/ui.
 *   - loose-empty-state     texto de lista vacía («Aún no…», «No hay…») en un <p>/<td>
 *                           suelto en vez de `EmptyList`.
 * Falla si algún archivo SUPERA su línea base (deuda registrada en
 * scripts/ui-consistency-baseline.json); los nuevos archivos parten de 0.
 * Uso: `node scripts/check-ui-consistency.mjs` · `--update` reescribe la línea base
 * (solo para bajarla después de limpiar).
 */
import { readFileSync, readdirSync, statSync, writeFileSync, existsSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const DIRS = ['apps/admin/src', 'apps/console/src']
const BASELINE = join(ROOT, 'scripts/ui-consistency-baseline.json')

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (name === 'node_modules' || name === '__tests__') continue
    if (statSync(p).isDirectory()) walk(p, out)
    else if (p.endsWith('.tsx')) out.push(p)
  }
  return out
}

const BUTTON = /<(button|Link|a)\b[^>]*className=[{"`'][^>]*\bbg-brand-primary\b[^>]*\brounded-(full|xl)\b[^>]*>/g
const BUTTON_REV = /<(button|Link|a)\b[^>]*className=[{"`'][^>]*\brounded-(full|xl)\b[^>]*\bbg-brand-primary\b[^>]*>/g
const EMPTY = /<(p|td)\b[^>]*>\s*(?:<T>)?\s*(Aún no|No hay )/g

/** Conteos de un archivo. PURA (exportada para pruebas). */
export function countLoose(src) {
  const buttons = new Set([...src.matchAll(BUTTON), ...src.matchAll(BUTTON_REV)].map((m) => m.index))
  return { 'loose-primary-button': buttons.size, 'loose-empty-state': [...src.matchAll(EMPTY)].length }
}

export function compare(current, baseline) {
  const over = []
  for (const [file, counts] of Object.entries(current)) {
    for (const [rule, n] of Object.entries(counts)) {
      const max = baseline[file]?.[rule] ?? 0
      if (n > max) over.push({ file, rule, n, max })
    }
  }
  return over
}

function main() {
  const current = {}
  for (const dir of DIRS) for (const f of walk(join(ROOT, dir))) {
    const c = countLoose(readFileSync(f, 'utf8'))
    if (c['loose-primary-button'] || c['loose-empty-state']) current[relative(ROOT, f)] = c
  }
  if (process.argv.includes('--update')) {
    writeFileSync(BASELINE, JSON.stringify(current, null, 2) + '\n')
    console.log(`Línea base actualizada: ${Object.keys(current).length} archivos con deuda visual.`)
    return
  }
  const baseline = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : {}
  const over = compare(current, baseline)
  const totals = Object.values(current).reduce((a, c) => ({ b: a.b + c['loose-primary-button'], e: a.e + c['loose-empty-state'] }), { b: 0, e: 0 })
  if (over.length) {
    for (const o of over) console.error(`✗ ${o.file}: ${o.rule} ${o.n} > ${o.max} (usa Button/buttonClass o EmptyList de @merkiai/ui)`)
    process.exit(1)
  }
  console.log(`✓ Consistencia visual (HU-532): sin deuda nueva · registrada: ${totals.b} botones armados a mano y ${totals.e} estados vacíos sueltos`)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main()
