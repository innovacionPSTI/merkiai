/**
 * POST /api/internal/retention/sweep — HU-185 AC-3 · retención de datos operativos.
 *
 * Lo dispara a diario la consola (server-to-server). Aplica la política de
 * `retentionPolicy()` a la BD compartida (una sola pasada, todos los tenants) y a
 * cada tenant dedicado que envía la consola (HU-438, vía la fábrica).
 * La auditoría es append-only para el panel (RLS sin DELETE): en celdas dedicadas
 * no se purga con este cliente y se conserva íntegra (la retira el operador).
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { createServerClient, purgeExpiredData, safeLog, type RetentionResult } from '@merkiai/database'
import { withInternalAuth } from '@/lib/internal-route'
import { getAdminDb } from '@/lib/admin-db'

export const dynamic = 'force-dynamic'

const total = (rows: RetentionResult[]) => rows.reduce((n, r) => n + r.deleted, 0)

export const POST = withInternalAuth(async (req: NextRequest) => {
  const body = (await req.json().catch(() => ({}))) as { dedicatedTenantIds?: unknown }
  const dedicated = Array.isArray(body.dedicatedTenantIds)
    ? body.dedicatedTenantIds.filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x))
    : []

  const shared = await purgeExpiredData(createServerClient())
  const perDedicated: Record<string, number> = {}
  let errors = shared.filter((r) => r.error).length
  for (const tenantId of dedicated) {
    try {
      const rows = await purgeExpiredData(getAdminDb(tenantId, 'retencion-cron'))
      perDedicated[tenantId] = total(rows)
      errors += rows.filter((r) => r.error).length
    } catch (e) {
      errors++
      safeLog('error', 'retention.sweep', `tenant ${tenantId}`, { error: e instanceof Error ? e.message : String(e) })
    }
  }
  if (errors) safeLog('warn', 'retention.sweep', 'tablas con error en la retención', { shared: shared.filter((r) => r.error) })
  return NextResponse.json({ shared, sharedDeleted: total(shared), dedicated: perDedicated, errors })
})
