/**
 * HU-438 · Destino de datos de un tenant por id (compartido o dedicado).
 *
 * Lo consume la fábrica única de conexiones del plano de tienda
 * (`createControlPlaneTargetResolver`) para los clientes que conocen el tenant
 * pero no el host: panel admin, webhooks, crons. Respuesta:
 *   `{ tenantId, dbRef, target: null }`            → clúster compartido
 *   `{ tenantId, dbRef, target: { url, anonKey, jwtSecret } }` → dedicado
 *
 * Seguridad: solo interno (`x-internal-secret`); no cachear (lleva secretos).
 * Fail-closed: si el tenant es dedicado y su destino no se resuelve → 503.
 */
import { NextRequest, NextResponse } from 'next/server'
import { platformDb } from '@/lib/platform-db'
import { hasInternalSecret } from '@/lib/auth'
import { isSharedDbRef, resolveDedicatedTarget } from '@/lib/dedicated-target'
import { getTenant } from '@merkiai/database/platform/tenants'

export const dynamic = 'force-dynamic'

const NO_STORE = { 'cache-control': 'no-store' }

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!hasInternalSecret(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const { id } = await params
  const db = platformDb()

  const { data: tenant, error } = await getTenant(db, id, 'id, db_ref')
  if (error) return NextResponse.json({ error: 'lookup_failed' }, { status: 503, headers: NO_STORE })
  if (!tenant) return NextResponse.json({ error: 'not_found' }, { status: 404, headers: NO_STORE })

  if (isSharedDbRef(tenant.db_ref)) {
    return NextResponse.json({ tenantId: tenant.id, dbRef: tenant.db_ref ?? null, target: null }, { headers: NO_STORE })
  }
  try {
    const target = await resolveDedicatedTarget(db, tenant.id, tenant.db_ref as string)
    return NextResponse.json({ tenantId: tenant.id, dbRef: tenant.db_ref, target }, { headers: NO_STORE })
  } catch (e) {
    return NextResponse.json(
      { error: 'dedicated_resolve_failed', detail: e instanceof Error ? e.message : 'error' },
      { status: 503, headers: NO_STORE },
    )
  }
}
