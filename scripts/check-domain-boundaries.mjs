#!/usr/bin/env node
/**
 * HU-195 / HU-197 · Guard de límites entre dominios.
 *
 * Verifica, con el mapa de `scripts/lib/domain-map.mjs`:
 *  1. Propiedad (HU-197 AC-1): toda tabla de las migraciones de tienda tiene UN dueño
 *     y todo módulo de `packages/database/src` pertenece a un dominio (o al kernel /
 *     a un orquestador declarado).
 *  2. Escrituras (HU-197 AC-2): un módulo solo hace insert/update/upsert/delete sobre
 *     tablas de su dominio. Los orquestadores declarados pueden cruzar.
 *  3. Importaciones (HU-195 AC-1 / HU-197 AC-3): un módulo solo importa de otro dominio
 *     su API pública (`api` del mapa) o el kernel.
 *  4. Independencia del transporte (HU-195 AC-3): `packages/database/src` no importa Next.
 *  5. Las apps no importan internals del paquete (`@merkiai/database/src/...`) fuera de tests.
 *
 * Trinquete: `scripts/domain-boundaries-baseline.json` guarda la deuda aceptada
 * (escrituras e importaciones cruzadas que ya existían). Falla solo lo NUEVO.
 *
 * Uso:
 *   node scripts/check-domain-boundaries.mjs            # verifica (exit 1 si hay algo nuevo)
 *   node scripts/check-domain-boundaries.mjs --update   # reescribe la línea base
 *   node scripts/check-domain-boundaries.mjs --json     # salida para herramientas
 *   node scripts/check-domain-boundaries.mjs --doc      # regenera docs/architecture/dominios.md
 */
import { readFileSync, readdirSync, existsSync, writeFileSync, statSync, mkdirSync } from 'node:fs'
import { join, relative, dirname, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DOMAINS, KERNEL, ORCHESTRATORS, moduleOwner, isPublicApi, tableOwner } from './lib/domain-map.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SRC = join(ROOT, 'packages/database/src')
const MIG = join(ROOT, 'packages/database/supabase/migrations')
const BASELINE = join(ROOT, 'scripts/domain-boundaries-baseline.json')
const DOC = join(ROOT, 'docs/architecture/dominios.md')

const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1')

/** Tablas creadas en un SQL. PURO. */
export function tablesInSql(sql) {
  const out = new Set()
  const s = sql.replace(/--[^\n]*/g, '')
  for (const m of s.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?([\w."]+)/gi)) {
    const n = m[1].replace(/"/g, '').replace(/^public\./i, '').toLowerCase()
    if (/^[a-z_][a-z0-9_]*$/.test(n)) out.add(n)
  }
  return out
}

/** Escrituras `.from('t')…insert/update/upsert/delete` de un fuente. PURO. */
export function writesInSource(src) {
  const s = strip(src)
  const out = new Set()
  const re = /\.from\(\s*['"]([a-z_][a-z0-9_]*)['"]\s*\)/g
  for (const m of s.matchAll(re)) {
    const rest = s.slice(m.index + m[0].length)
    const lines = rest.split('\n')
    let chain = lines[0]
    for (let i = 1; i < lines.length; i++) {
      const tl = lines[i].trimStart()
      if (tl.startsWith('.')) chain += '\n' + tl
      else if (/^[)}\],]/.test(tl) || tl === '') { if (tl === '') break; continue }
      else if (/^[\w'"`{[]/.test(tl) && !/^\.?(insert|update|upsert|delete)\(/.test(tl)) {
        // argumentos multilínea de un método encadenado: siguen dentro de la cadena
        if (/\(\s*$|\{\s*$|,\s*$/.test(lines[i - 1])) continue
        break
      }
    }
    // corta en el siguiente `.from(` para no atribuir escrituras de otra consulta
    const cut = chain.search(/\.from\(/)
    const body = cut >= 0 ? chain.slice(0, cut) : chain
    if (/\.(insert|update|upsert|delete)\(/.test(body)) out.add(m[1])
  }
  return out
}

/** Importaciones relativas de un fuente, resueltas a módulos (sin extensión). PURO. */
export function importsInSource(src, fromMod) {
  const out = new Set()
  const s = strip(src)
  for (const m of s.matchAll(/(?:import|export)\s[^'"]*?from\s+['"](\.{1,2}\/[^'"]+)['"]|import\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g)) {
    // Solo tipos (`import type` / `export type`): no acoplan en tiempo de ejecución.
    if (/^(import|export)\s+type\s/.test(m[0])) continue
    const spec = m[1] ?? m[2]
    let target = posix.normalize(posix.join(posix.dirname(fromMod), spec)).replace(/\.(ts|tsx|js|mjs)$/, '')
    out.add(target)
  }
  return out
}

function walk(dir, acc = []) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f)
    if (statSync(p).isDirectory()) { if (f !== '__tests__' && f !== 'node_modules') walk(p, acc) }
    else if (/\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.endsWith('.d.ts')) acc.push(p)
  }
  return acc
}

function resolveModule(mod, known) {
  if (known.has(mod)) return mod
  if (known.has(mod + '/index')) return mod + '/index'
  return mod
}

export function analyzeRepo() {
  const files = walk(SRC)
  const mods = new Map(files.map((f) => [relative(SRC, f).split('\\').join('/').replace(/\.(ts|tsx)$/, ''), f]))
  const known = new Set(mods.keys())
  const problems = { unownedTables: [], dupTables: [], unownedModules: [], unknownTables: [], next: [], appDeep: [] }
  const writes = new Set()
  const imports = new Set()

  // 1. tablas
  const sqlFiles = []
  for (const f of readdirSync(MIG)) if (f.endsWith('.sql')) sqlFiles.push(join(MIG, f))
  if (existsSync(join(MIG, 'e17'))) for (const f of readdirSync(join(MIG, 'e17'))) if (f.endsWith('.sql')) sqlFiles.push(join(MIG, 'e17', f))
  const tables = new Set()
  for (const f of sqlFiles) for (const t of tablesInSql(readFileSync(f, 'utf8'))) tables.add(t)
  for (const t of tables) if (!tableOwner(t)) problems.unownedTables.push(t)
  const seen = new Map()
  for (const [name, d] of Object.entries(DOMAINS)) for (const t of d.tables) {
    if (seen.has(t)) problems.dupTables.push(`${t} (${seen.get(t)}, ${name})`)
    seen.set(t, name)
    if (!tables.has(t)) problems.unknownTables.push(`${t} (${name})`)
  }

  for (const [mod, file] of mods) {
    const owner = moduleOwner(mod)
    if (!owner) { problems.unownedModules.push(mod); continue }
    const src = readFileSync(file, 'utf8')
    // 4. Next
    if (/from\s+['"]next(\/[^'"]*)?['"]/.test(src)) problems.next.push(mod)
    // 2. escrituras
    if (owner !== 'orchestrator') {
      for (const t of writesInSource(src)) {
        const to = tableOwner(t)
        if (to && to !== owner && owner !== 'kernel') writes.add(`${mod} → ${t} (${to})`)
      }
    }
    // 3. importaciones
    if (owner === 'orchestrator' || owner === 'kernel') continue
    for (const raw of importsInSource(src, mod)) {
      const target = resolveModule(raw, known)
      const tOwner = moduleOwner(target)
      if (!tOwner || tOwner === 'kernel' || tOwner === owner) continue
      if (tOwner === 'orchestrator') { imports.add(`${mod} → ${target} (orquestador)`); continue }
      if (!isPublicApi(target, tOwner)) imports.add(`${mod} → ${target} (${tOwner}, interno)`)
    }
  }

  // 5. apps sin internals
  for (const app of ['web', 'admin', 'console', 'pos']) {
    const dir = join(ROOT, 'apps', app, 'src')
    if (!existsSync(dir)) continue
    for (const f of walk(dir)) {
      if (/__tests__/.test(f)) continue
      if (/['"]@merkiai\/database\/src\//.test(readFileSync(f, 'utf8'))) problems.appDeep.push(relative(ROOT, f))
    }
  }

  return { tables: [...tables].sort(), modules: [...known].sort(), problems, writes: [...writes].sort(), imports: [...imports].sort() }
}

function writeDoc(r) {
  const lines = ['# Dominios de Merkiai (HU-195 / HU-197)', '',
    '> Generado por `node scripts/check-domain-boundaries.mjs --doc` a partir de `scripts/lib/domain-map.mjs`. No editar a mano.', '',
    'Cada tabla tiene **un dueño**: solo los módulos de ese dominio la escriben. Otro dominio la lee por la **API pública** del dueño o reacciona a sus **eventos** (`domain_events`, HU-196). El guard `check-domain-boundaries` lo verifica en CI y solo deja pasar la deuda ya registrada en `scripts/domain-boundaries-baseline.json`.', '',
    '| Dominio | Qué cubre | Tablas | API pública |', '|---|---|---|---|']
  for (const [name, d] of Object.entries(DOMAINS)) {
    lines.push(`| **${name}** | ${d.description} | ${d.tables.map((t) => '`' + t + '`').join(', ')} | ${d.api.map((m) => '`' + m + '`').join(', ')} |`)
  }
  lines.push('', '## Kernel compartido', '', KERNEL.map((m) => '`' + m + '`').join(', '), '',
    '## Orquestadores (cruzan dominios a propósito)', '', '| Módulo | Motivo |', '|---|---|',
    ...Object.entries(ORCHESTRATORS).map(([m, why]) => `| \`${m}\` | ${why} |`), '',
    '## Deuda registrada', '', `- Escrituras cruzadas aceptadas: **${r.writes.length}**`, `- Importaciones de internals de otro dominio: **${r.imports.length}**`, '',
    'Para bajar la deuda: mover la escritura a una función del dominio dueño (y llamarla), o publicar un evento y que el dueño reaccione. Luego `node scripts/check-domain-boundaries.mjs --update`.', '')
  mkdirSync(dirname(DOC), { recursive: true })
  writeFileSync(DOC, lines.join('\n'))
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]
if (isMain) {
  const args = new Set(process.argv.slice(2))
  const r = analyzeRepo()
  if (args.has('--json')) { console.log(JSON.stringify(r, null, 2)); process.exit(0) }
  if (args.has('--doc')) { writeDoc(r); console.log(`✓ ${relative(ROOT, DOC)} regenerado`) }
  if (args.has('--update')) {
    writeFileSync(BASELINE, JSON.stringify({ writes: r.writes, imports: r.imports }, null, 2) + '\n')
    console.log(`✓ Línea base actualizada: ${r.writes.length} escrituras y ${r.imports.length} importaciones cruzadas`)
  }
  const base = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : { writes: [], imports: [] }
  const newWrites = r.writes.filter((w) => !base.writes.includes(w))
  const newImports = r.imports.filter((i) => !base.imports.includes(i))
  const p = r.problems
  const errors = [
    ...p.unownedTables.map((t) => `tabla sin dueño en el mapa de dominios: ${t}`),
    ...p.dupTables.map((t) => `tabla con dos dueños: ${t}`),
    ...p.unknownTables.map((t) => `tabla del mapa que no existe en las migraciones: ${t}`),
    ...p.unownedModules.map((m) => `módulo sin dominio: packages/database/src/${m}`),
    ...p.next.map((m) => `la capa de dominio no debe importar Next: ${m}`),
    ...p.appDeep.map((f) => `importa internals de @merkiai/database: ${f}`),
    ...newWrites.map((w) => `escritura en tabla de otro dominio: ${w}`),
    ...newImports.map((i) => `importación de un interno de otro dominio: ${i}`),
  ]
  const fixed = [...base.writes.filter((w) => !r.writes.includes(w)), ...base.imports.filter((i) => !r.imports.includes(i))]
  if (fixed.length) console.log(`ℹ ${fixed.length} entrada(s) de la línea base ya no ocurren; corre --update para bajarla.`)
  if (errors.length) {
    for (const e of errors) console.log('✗ ' + e)
    console.log(`\n${errors.length} problema(s) de límites entre dominios. Ver docs/architecture/dominios.md`)
    process.exit(1)
  }
  console.log(`✓ Límites entre dominios (HU-195/197): ${Object.keys(DOMAINS).length} dominios · ${r.tables.length} tablas con dueño · ${r.modules.length} módulos · deuda registrada: ${r.writes.length} escrituras y ${r.imports.length} importaciones cruzadas`)
}
