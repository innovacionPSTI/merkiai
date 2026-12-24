#!/usr/bin/env node
/**
 * HU-438 AC-1 · Guard de la fábrica única de conexiones.
 *
 * En el plano de tienda (apps/web, apps/admin) TODO cliente de datos de un tenant
 * debe salir de la fábrica (`getAdminDb`, `getMachineDb`, `getTenantDb`,
 * `getRequest*Db`), que enruta a la BD compartida o a la dedicada del tenant.
 *
 * Falla (exit 1) si un archivo de app (no test):
 *   1. importa `createTenantClient` / `createRoutedTenantClient` fuera de la fábrica;
 *   2. importa valores de `@supabase/supabase-js` (crear clientes a mano);
 *   3. usa `createServerClient` (service-role, siempre BD compartida) sin estar
 *      en la lista de excepciones justificadas de abajo.
 *
 * Uso: `node scripts/check-db-clients.mjs` (CI).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const APPS = ['apps/web/src', 'apps/admin/src']

/** Únicos archivos que pueden construir clientes de tenant. */
const FACTORY = new Set([
  'apps/web/src/lib/tenant-db.ts',
  'apps/web/src/lib/machine-db.ts',
  'apps/admin/src/lib/admin-db.ts',
])

/**
 * Excepciones service-role (BD compartida) con su motivo. Cada entrada nueva
 * requiere revisión: un tenant dedicado NO vive en la BD compartida.
 */
const SERVICE_ROLE_ALLOW = {
  'apps/admin/src/lib/auth.ts': 'identidad del operador (profiles, compartida)',
  'apps/admin/src/lib/ui-locale.ts': 'idioma del panel (profiles, compartida)',
  'apps/admin/src/app/actions/ui-locale.ts': 'idioma del panel (profiles, compartida)',
  'apps/admin/src/app/api/internal/owners/route.ts': 'alta de dueños (profiles, compartida)',
  'apps/admin/src/lib/provisioning-db.ts': 'seed/purga de tenants compartidos (sin dueño aún); dedicados van por la fábrica',
  'apps/admin/src/app/api/admin/upload/route.ts': 'storage sin RLS (modo legado); pendiente celda dedicada',
  'apps/admin/src/app/api/internal/carts/remind/route.ts': 'descubre tenants con carritos abiertos en la BD compartida; los dedicados los envía la consola',
  'apps/admin/src/app/api/internal/einvoicing/process/route.ts': 'HU-166 · descubre tenants con documentos fiscales pendientes en la BD compartida; los dedicados los envía la consola',
  'apps/admin/src/app/api/internal/webhooks/deliver/route.ts': 'HU-165 · descubre tenants con entregas de webhooks vencidas en la BD compartida; los dedicados los envía la consola',
  'apps/admin/src/app/api/internal/events/dispatch/route.ts': 'HU-196 · descubre tenants con eventos de dominio vencidos en la BD compartida; los dedicados los envía la consola',
  'apps/admin/src/app/api/internal/backups/run/route.ts': 'HU-133 · descubre tenants con respaldo programado vencido en la BD compartida; los dedicados los envía la consola',
  'apps/admin/src/app/api/internal/pos/goals-digest/route.ts': 'HU-526 · descubre tenants con el resumen de metas activo en la BD compartida (solo tenant_id); los dedicados los envía la consola',
  'apps/admin/src/app/api/internal/retention/sweep/route.ts': 'purga de retención en la BD compartida (todos los tenants); los dedicados van por la fábrica',
  'apps/admin/src/app/api/internal/receivables/sweep/route.ts': 'descubre tenants con cartera abierta en la BD compartida; los dedicados los envía la consola',
  'apps/admin/src/app/api/internal/memberships/sweep/route.ts': 'descubre tenants con membresías vivas en la BD compartida (solo tenant_id); los dedicados los envía la consola',
  'apps/web/src/app/api/webhooks/skydropx/route.ts': 'solo compatibilidad: webhook con URL global (sin dominio de tienda); por host usa la fábrica',
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) {
      if (name === 'node_modules' || name === '__tests__' || name === '.next') continue
      walk(p, out)
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) {
      out.push(p)
    }
  }
  return out
}

/** Sentencias import (multi-línea) del archivo. */
function imports(src) {
  return [...src.matchAll(/import\s+(type\s+)?([\s\S]*?)\s+from\s+['"]([^'"]+)['"]/g)]
    .map((m) => ({ typeOnly: !!m[1], names: m[2], from: m[3] }))
}

const errors = []
for (const base of APPS) {
  for (const file of walk(join(ROOT, base))) {
    const rel = relative(ROOT, file).split('\\').join('/')
    const src = readFileSync(file, 'utf8')
    for (const imp of imports(src)) {
      if (imp.typeOnly) continue
      if (imp.from === '@supabase/supabase-js' && !/^\{\s*type\s/.test(imp.names)) {
        const valueNames = imp.names.replace(/[{}]/g, '').split(',').map((s) => s.trim()).filter((s) => s && !s.startsWith('type '))
        if (valueNames.length) errors.push(`${rel}: importa ${valueNames.join(', ')} de @supabase/supabase-js (usa la fábrica de conexiones)`)
      }
      if (imp.from === '@merkiai/tenancy' && /\bcreate(Routed)?TenantClient\b/.test(imp.names) && !FACTORY.has(rel)) {
        errors.push(`${rel}: crea clientes de tenant fuera de la fábrica (usa getAdminDb/getMachineDb/getTenantDb)`)
      }
      if (imp.from.startsWith('@merkiai/database') && /\bcreateServerClient\b/.test(imp.names) && !SERVICE_ROLE_ALLOW[rel]) {
        errors.push(`${rel}: usa createServerClient (service-role, solo BD compartida). Usa la fábrica o justifica la excepción en scripts/check-db-clients.mjs`)
      }
    }
  }
}

// Excepciones obsoletas: obliga a limpiar la lista cuando se migra un archivo.
for (const rel of Object.keys(SERVICE_ROLE_ALLOW)) {
  let src = ''
  try { src = readFileSync(join(ROOT, rel), 'utf8') } catch { /* borrado */ }
  if (!/\bcreateServerClient\b/.test(src)) errors.push(`${rel}: excepción obsoleta en SERVICE_ROLE_ALLOW (ya no usa createServerClient)`)
}

if (errors.length) {
  console.error('✗ Guard de conexiones (HU-438):\n  ' + errors.join('\n  '))
  process.exit(1)
}
console.log(`✓ Guard de conexiones (HU-438): fábrica única respetada (${Object.keys(SERVICE_ROLE_ALLOW).length} excepciones service-role justificadas)`)
