#!/usr/bin/env node
/**
 * HU-184 · Cifra / re-cifra `integration_instances.credentials` con la llave
 * ACTIVA de `CREDENTIALS_ENCRYPTION_KEYS` (rotación sin downtime).
 *
 *   DATABASE_URL=postgres://… CREDENTIALS_ENCRYPTION_KEYS="k2:…,k1:…" \
 *     node scripts/reseal-credentials.mjs [--dry-run]
 *
 * - Filas en claro (previas a HU-184) → se cifran.
 * - Filas cifradas con otra llave → se descifran con la anterior y se cifran con la activa.
 * - Filas ya con la llave activa → no se tocan (idempotente).
 * Todo en UNA transacción; si una fila falla (llave ausente) se aborta sin cambios.
 * Imprime un resumen (sin secretos) para dejar evidencia de la rotación.
 */
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const require = createRequire(import.meta.url)
const ts = require('typescript')

/** Carga `secret-box.ts` sin build (solo depende de node:crypto). */
function loadSecretBox() {
  const src = readFileSync(`${ROOT}packages/database/src/lib/secret-box.ts`, 'utf8')
  const { outputText } = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } })
  const module = { exports: {} }
  new Function('module', 'exports', 'require', outputText)(module, module.exports, require)
  return module.exports
}

const dryRun = process.argv.includes('--dry-run')
const url = process.env.DATABASE_URL
if (!url) { console.error('✗ DATABASE_URL requerido'); process.exit(1) }

const box = loadSecretBox()
const keyring = box.parseKeyring(process.env.CREDENTIALS_ENCRYPTION_KEYS)
if (!keyring.primary) { console.error('✗ CREDENTIALS_ENCRYPTION_KEYS requerido (la primera llave es la activa)'); process.exit(1) }

const psql = (sql) => execFileSync('psql', [url, '-v', 'ON_ERROR_STOP=1', '-At', '-c', sql], { encoding: 'utf8' })
const rows = JSON.parse(psql("select coalesce(json_agg(json_build_object('id', id, 'credentials', credentials)), '[]') from public.integration_instances") || '[]')

const updates = []
const summary = { total: rows.length, encrypted: 0, rotated: 0, unchanged: 0, activeKid: keyring.primary.kid }
for (const r of rows) {
  const wasSealed = box.isSealed(r.credentials)
  const next = box.resealCredentials(r.credentials, keyring)
  if (!next) { summary.unchanged++; continue }
  wasSealed ? summary.rotated++ : summary.encrypted++
  updates.push(`update public.integration_instances set credentials = $cred$${JSON.stringify(next)}$cred$::jsonb where id = '${String(r.id).replace(/[^0-9a-f-]/gi, '')}';`)
}

if (!dryRun && updates.length) psql(`begin;\n${updates.join('\n')}\ncommit;`)
console.log(`${dryRun ? '(dry-run) ' : ''}✓ credenciales: ${JSON.stringify(summary)}`)
