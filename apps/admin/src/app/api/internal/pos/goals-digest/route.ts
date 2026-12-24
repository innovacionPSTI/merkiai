/**
 * POST /api/internal/pos/goals-digest — HU-526 · resumen de metas por correo.
 *
 * Lo dispara a diario la consola junto con la retención (server-to-server). Para cada
 * tienda con el resumen activo decide si toca (lunes → avance; primera corrida del
 * mes → cierre del anterior), envía y marca la fecha para no repetir.
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { createServerClient, listTenantsWithGoalsDigest, getGoalsDigestState, markGoalsDigestSent, safeLog } from '@merkiai/database'
import { goalsDigestDue } from '@merkiai/database/pos'
import { withInternalAuth } from '@/lib/internal-route'
import { getAdminDb } from '@/lib/admin-db'
import { verifiedDedicatedTenants } from '@/lib/internal-tenants'
import { sendGoalsDigest } from '@/lib/pos-goals-digest'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export const POST = withInternalAuth(async (req: NextRequest) => {
  // HU-198 · solo los tenants dedicados con contexto firmado por la consola.
  const dedicated = await verifiedDedicatedTenants(await req.json().catch(() => ({})), 'pos/goals-digest')
  const tenants = [...new Set([...(await listTenantsWithGoalsDigest(createServerClient()).catch(() => [])), ...dedicated])]
  const now = new Date()
  const out = { tenants: tenants.length, sent: 0, advisors: 0, supervisors: 0, errors: 0 }
  for (const tenantId of tenants) {
    try {
      const db = getAdminDb(tenantId, 'metas-cron')
      const state = await getGoalsDigestState(db, tenantId)
      const due = goalsDigestDue(state.enabled, state.sentAt, now)
      if (!due) continue
      const r = await sendGoalsDigest(db, tenantId, due.period, due.final)
      if (r.skipped) continue
      await markGoalsDigestSent(db, tenantId, now)
      out.sent++; out.advisors += r.advisors; out.supervisors += r.supervisors; out.errors += r.errors
    } catch (e) {
      out.errors++
      safeLog('error', 'pos.goals_digest', `tenant ${tenantId}`, { error: e instanceof Error ? e.message : String(e) })
    }
  }
  return NextResponse.json(out)
})
