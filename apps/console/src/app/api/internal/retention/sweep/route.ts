/**
 * Barrido DIARIO de retención de datos (HU-185 AC-3). Los datos operativos viven
 * en la BD de tienda → los purga el admin; la consola solo dispara y le pasa
 * los tenants dedicados (HU-438).
 *  - `GET`  → Vercel Cron (`vercel.json`), autenticado con `CRON_SECRET`.
 *  - `POST` → disparo manual server-to-server (`x-internal-secret`).
 */
import { NextRequest, NextResponse } from 'next/server'
import { hasCronSecret, hasInternalSecret } from '@/lib/auth'
import { platformDb } from '@/lib/platform-db'
import { listDedicatedTenantIds } from '@merkiai/database/platform/tenants'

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
      headers: { 'x-internal-secret': process.env.INTERNAL_API_SECRET, 'content-type': 'application/json' },
      body: JSON.stringify({ dedicatedTenantIds }),
      cache: 'no-store',
    })
    return NextResponse.json(await r.json().catch(() => ({ status: r.status })), { status: r.ok ? 200 : 502 })
  } catch (err) {
    return NextResponse.json({ error: 'sweep_failed', detail: String((err as Error)?.message ?? err) }, { status: 502 })
  }
}

export async function GET(req: NextRequest) {
  if (!hasCronSecret(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  return run()
}

export async function POST(req: NextRequest) {
  if (!hasInternalSecret(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  return run()
}
