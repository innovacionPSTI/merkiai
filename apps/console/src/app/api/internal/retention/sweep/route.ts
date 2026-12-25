/**
 * Barrido DIARIO de retención de datos (HU-185 AC-3), de respaldos programados (HU-133) y del resumen de metas del POS (HU-526). Los datos operativos viven
 * en la BD de tienda → los purga el admin; la consola solo dispara y le pasa
 * los tenants dedicados (HU-438).
 *  - `GET`  → Vercel Cron (`vercel.json`), autenticado con `CRON_SECRET`.
 *  - `POST` → disparo manual server-to-server (`x-internal-secret`).
 */
import { NextRequest, NextResponse } from 'next/server'
import { hasCronSecret, hasInternalSecret } from '@/lib/auth'
import { platformDb } from '@/lib/platform-db'
import { listDedicatedTenantIds } from '@merkiai/database/platform/tenants'
import { internalHeaders, internalTenantBody } from '@/lib/internal-tenants'
import { withSpan } from '@merkiai/database'

export const dynamic = 'force-dynamic'

async function run() {
  const adminUrl = process.env.ADMIN_APP_URL
  if (!adminUrl || !process.env.INTERNAL_API_SECRET) {
    return NextResponse.json({ skipped: 'ADMIN_APP_URL/INTERNAL_API_SECRET no configurados' })
  }
  try {
    const dedicatedTenantIds = await listDedicatedTenantIds(platformDb()).catch(() => [])
    const r = await fetch(`${adminUrl.replace(/\/$/, '')}/api/internal/retention/sweep`, {
      method: 'POST',
      headers: internalHeaders(),
      body: await internalTenantBody(dedicatedTenantIds),
      cache: 'no-store',
    })
    // HU-133 · en el mismo barrido diario se crean los respaldos programados vencidos.
    const backups = await fetch(`${adminUrl.replace(/\/$/, '')}/api/internal/backups/run`, {
      method: 'POST',
      headers: internalHeaders(),
      body: await internalTenantBody(dedicatedTenantIds),
      cache: 'no-store',
    }).then(async (x) => (x.ok ? x.json() : { status: x.status })).catch((e) => ({ error: String((e as Error)?.message ?? e) }))
    // HU-526 · resumen de metas del POS por correo (cada tienda decide si le toca hoy).
    const goalsDigest = await fetch(`${adminUrl.replace(/\/$/, '')}/api/internal/pos/goals-digest`, {
      method: 'POST',
      headers: internalHeaders(),
      body: await internalTenantBody(dedicatedTenantIds),
      cache: 'no-store',
    }).then(async (x) => (x.ok ? x.json() : { status: x.status })).catch((e) => ({ error: String((e as Error)?.message ?? e) }))
    const retention = await r.json().catch(() => ({ status: r.status }))
    return NextResponse.json({ ...retention, backups, goalsDigest }, { status: r.ok ? 200 : 502 })
  } catch (err) {
    return NextResponse.json({ error: 'sweep_failed', detail: String((err as Error)?.message ?? err) }, { status: 502 })
  }
}

// HU-199 F2 · el barrido es la raíz de la traza; sus llamadas al panel la continúan.
const traced = () => withSpan('cron retention/sweep', { 'merkiai.app': 'console' }, run, { kind: 'server' })

export async function GET(req: NextRequest) {
  if (!hasCronSecret(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  return traced()
}

export async function POST(req: NextRequest) {
  if (!hasInternalSecret(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  return traced()
}
