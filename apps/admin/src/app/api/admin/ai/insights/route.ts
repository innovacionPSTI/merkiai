/**
 * HU-142 AC-2 · Resumen en lenguaje natural de los patrones de compra (CU-IA-08).
 * El modelo recibe SOLO cifras agregadas y debe citarlas; no ve clientes.
 *   POST { days } → { summary: { headline, findings, actions }, patterns }
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { userCanAccess } from '@/lib/roles'
import { getAdminDb } from '@/lib/admin-db'
import { aiConfigured, aiPlanLimit, buildAIContext } from '@/lib/ai-context'
import { aiFail } from '@/lib/ai-messages'
import { runAITask, insightsTask, getPurchasePatterns, listMarkets, storeDefaultLocale, getStoreEmailSettings, type InsightsSummary } from '@merkiai/database'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST(req: NextRequest) {
  const adminUser = await getAdminUser()
  if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  if (!userCanAccess(adminUser, 'pedidos')) return NextResponse.json({ error: 'No autorizado' }, { status: 403 })
  if (!aiConfigured()) return aiFail('disabled')
  const tenantId = adminUser.tenantId
  const plan = await aiPlanLimit(tenantId)
  if (!plan.ok) return aiFail(plan.reason)

  const body = (await req.json().catch(() => ({}))) as { days?: unknown }
  const days = [30, 90, 180, 365].includes(Number(body.days)) ? Number(body.days) : 90
  const db = getAdminDb(tenantId)
  const patterns = await getPurchasePatterns(db, tenantId, days)
  if (patterns.orders < 5) return NextResponse.json({ error: 'Aún hay pocos pedidos en el período para un resumen útil (mínimo 5).' }, { status: 422 })
  const [markets, store] = await Promise.all([listMarkets(db, tenantId).catch(() => []), getStoreEmailSettings(db).catch(() => null)])
  const r = await runAITask<InsightsSummary>(
    buildAIContext(tenantId, { email: adminUser.email, role: adminUser.role }, plan.monthlyLimit),
    insightsTask({ patterns, locale: storeDefaultLocale(markets), storeName: store?.store_name ?? undefined }),
  )
  if ('reason' in r) return aiFail(r.reason)
  return NextResponse.json({ summary: r.data, aiGenerated: true })
}
