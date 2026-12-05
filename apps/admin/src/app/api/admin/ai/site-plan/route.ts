/**
 * HU-224c · «Vestir la web» completo, paso 1: PLAN de páginas (sin crear nada).
 * El panel muestra el plan para editarlo y luego crea cada página en borrador con
 * `/api/admin/ai/page-draft` (una generación por página: cobro por generación).
 * Función del plan `ai_design`.
 *   POST { brief } → { plan: { summary, pages: [{ label, purpose }] } }
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { userCanAccess } from '@/lib/roles'
import { getAdminDb } from '@/lib/admin-db'
import { aiConfigured, aiPlanLimit, buildAIContext } from '@/lib/ai-context'
import { aiFail } from '@/lib/ai-messages'
import { getTenantEntitlements, resolveFeature, FEATURES } from '@/lib/entitlements'
import { runAITask, sitePlanTask, filterSitePlan, getPages, listMarkets, storeDefaultLocale, getStoreEmailSettings, type SitePlan } from '@merkiai/database'

export const dynamic = 'force-dynamic'
export const maxDuration = 90

export async function POST(req: NextRequest) {
  const adminUser = await getAdminUser()
  if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  if (!userCanAccess(adminUser, 'contenido')) return NextResponse.json({ error: 'No autorizado' }, { status: 403 })
  if (!aiConfigured()) return aiFail('disabled')
  const tenantId = adminUser.tenantId
  const { entitlements } = await getTenantEntitlements(tenantId)
  if (entitlements && !resolveFeature(entitlements, FEATURES.AI_DESIGN)) {
    return NextResponse.json({ error: 'Tu plan no incluye el diseño de páginas con IA.', reason: 'plan' }, { status: 403 })
  }
  const body = (await req.json().catch(() => ({}))) as { brief?: unknown }
  const brief = typeof body.brief === 'string' ? body.brief.trim() : ''
  if (brief.length < 20) return NextResponse.json({ error: 'Cuéntanos un poco más de tu negocio y de lo que quieres en el sitio.' }, { status: 400 })

  const plan = await aiPlanLimit(tenantId)
  if (!plan.ok) return aiFail(plan.reason)

  const db = getAdminDb(tenantId)
  const [markets, store, pages] = await Promise.all([
    listMarkets(db, tenantId).catch(() => []), getStoreEmailSettings(db).catch(() => null), getPages(db).catch(() => []),
  ])
  const r = await runAITask<SitePlan>(
    buildAIContext(tenantId, { email: adminUser.email, role: adminUser.role }, plan.monthlyLimit),
    sitePlanTask({ brief, existingPages: pages.map((p) => p.label), storeName: store?.store_name ?? undefined, locale: storeDefaultLocale(markets) }),
  )
  if ('reason' in r) return aiFail(r.reason)
  const filtered = filterSitePlan(r.data!, pages)
  if (!filtered.pages.length) return NextResponse.json({ error: 'Tu sitio ya tiene las páginas que la IA sugeriría. Prueba con un encargo distinto.' }, { status: 422 })
  return NextResponse.json({ plan: filtered, aiGenerated: true })
}
