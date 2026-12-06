/**
 * POST /api/internal/einvoicing/process — HU-166 · numera y emite los documentos
 * fiscales pendientes con el proveedor activo de cada tienda. Lo dispara la
 * consola cada 10 minutos (server-to-server). Tenants: los que tienen pendientes
 * vencidos en la BD compartida + los dedicados que envía la consola (HU-438).
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { createServerClient, listTenantsWithPendingFiscalDocs, processFiscalDocuments, safeLog } from '@merkiai/database'
import { withInternalAuth } from '@/lib/internal-route'
import { getAdminDb } from '@/lib/admin-db'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

/** Solo en producción se exige un proveedor real (el simulado queda bloqueado). */
const isProduction = () => process.env.VERCEL_ENV === 'production'

export const POST = withInternalAuth(async (req: NextRequest) => {
  const body = (await req.json().catch(() => ({}))) as { dedicatedTenantIds?: unknown }
  const dedicated = Array.isArray(body.dedicatedTenantIds)
    ? body.dedicatedTenantIds.filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x))
    : []
  const tenants = [...new Set([...(await listTenantsWithPendingFiscalDocs(createServerClient()).catch(() => [])), ...dedicated])]
  const total = { tenants: tenants.length, processed: 0, issued: 0, waiting: 0, failed: 0, errors: 0 }
  for (const tenantId of tenants) {
    try {
      const r = await processFiscalDocuments(getAdminDb(tenantId, 'einvoicing-cron'), tenantId, { production: isProduction(), limit: 50 })
      total.processed += r.processed; total.issued += r.issued; total.waiting += r.waiting; total.failed += r.failed
    } catch (e) {
      total.errors++
      safeLog('error', 'einvoicing.process', `tenant ${tenantId}`, { error: e instanceof Error ? e.message : String(e) })
    }
  }
  return NextResponse.json(total)
})
