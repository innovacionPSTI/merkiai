/**
 * POST /api/internal/events/dispatch — HU-196 · despacha los eventos de dominio
 * vencidos (outbox) a los consumidores del panel. Lo dispara la consola junto
 * con el barrido de webhooks (server-to-server). Tenants: los que tienen eventos
 * vencidos en la BD compartida + los dedicados que envía la consola.
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { createServerClient, listTenantsWithDueDomainEvents, dispatchDomainEvents, outboxTransport, safeLog } from '@merkiai/database'
import { withInternalAuth } from '@/lib/internal-route'
import { getAdminDb } from '@/lib/admin-db'
import { ADMIN_CONSUMERS } from '@/lib/domain-consumers'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export const POST = withInternalAuth(async (req: NextRequest) => {
  const body = (await req.json().catch(() => ({}))) as { dedicatedTenantIds?: unknown }
  const dedicated = Array.isArray(body.dedicatedTenantIds)
    ? body.dedicatedTenantIds.filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x))
    : []
  const tenants = [...new Set([...(await listTenantsWithDueDomainEvents(createServerClient()).catch(() => [])), ...dedicated])]
  const total = { tenants: tenants.length, claimed: 0, done: 0, retried: 0, dead: 0, errors: 0 }
  for (const tenantId of tenants) {
    try {
      const r = await dispatchDomainEvents(outboxTransport(getAdminDb(tenantId, 'domain-events')), tenantId, ADMIN_CONSUMERS, { limit: 100 })
      total.claimed += r.claimed; total.done += r.done; total.retried += r.retried; total.dead += r.dead
    } catch (e) {
      total.errors++
      safeLog('error', 'domain-events.dispatch', `tenant ${tenantId}`, { error: e instanceof Error ? e.message : String(e) })
    }
  }
  return NextResponse.json(total)
})
