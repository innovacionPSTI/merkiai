/**
 * POST /api/internal/webhooks/deliver — HU-165 · entrega los webhooks vencidos.
 * Lo dispara la consola cada 5 minutos (server-to-server). Tenants: los que
 * tienen entregas vencidas en la BD compartida + los dedicados que envía la
 * consola (HU-438); cada uno se opera con `getAdminDb` (fábrica → su base).
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { createServerClient, listTenantsWithDueWebhooks, deliverDueWebhooks, safeLog } from '@merkiai/database'
import { withInternalAuth } from '@/lib/internal-route'
import { getAdminDb } from '@/lib/admin-db'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export const POST = withInternalAuth(async (req: NextRequest) => {
  const body = (await req.json().catch(() => ({}))) as { dedicatedTenantIds?: unknown }
  const dedicated = Array.isArray(body.dedicatedTenantIds)
    ? body.dedicatedTenantIds.filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x))
    : []
  const tenants = [...new Set([...(await listTenantsWithDueWebhooks(createServerClient()).catch(() => [])), ...dedicated])]
  const total = { tenants: tenants.length, delivered: 0, failed: 0, dead: 0, errors: 0 }
  for (const tenantId of tenants) {
    try {
      const r = await deliverDueWebhooks(getAdminDb(tenantId, 'webhooks-cron'), tenantId, 100)
      total.delivered += r.delivered; total.failed += r.failed; total.dead += r.dead
    } catch (e) {
      total.errors++
      safeLog('error', 'webhooks.deliver', `tenant ${tenantId}`, { error: e instanceof Error ? e.message : String(e) })
    }
  }
  return NextResponse.json(total)
})
