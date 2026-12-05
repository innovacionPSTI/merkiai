/**
 * HU-224b / HU-143 · Propuesta de apariencia con IA. Devuelve una PROPUESTA de
 * tema (no guarda nada): el panel la abre en el editor de temas con vista previa
 * y verificación de contraste; guardar crea un tema inactivo y activarlo es
 * decisión del comerciante. Función del plan `ai_design`.
 *   POST { brief } → { proposal: { name, rationale, colors, font_display, font_body, adjusted } }
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { aiConfigured, aiPlanLimit, buildAIContext } from '@/lib/ai-context'
import { aiFail } from '@/lib/ai-messages'
import { getTenantEntitlements, resolveFeature, FEATURES } from '@/lib/entitlements'
import { runAITask, themeProposalTask, normalizeThemeProposal, listMarkets, storeDefaultLocale, getStoreEmailSettings, getActiveTheme } from '@merkiai/database'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const adminUser = await getAdminUser()
  if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  if (!['super_admin', 'admin', 'gestor_tienda'].includes(adminUser.role)) return NextResponse.json({ error: 'Permisos insuficientes' }, { status: 403 })
  if (!aiConfigured()) return aiFail('disabled')

  const tenantId = adminUser.tenantId
  const { entitlements } = await getTenantEntitlements(tenantId)
  if (entitlements && !resolveFeature(entitlements, FEATURES.AI_DESIGN)) {
    return NextResponse.json({ error: 'Tu plan no incluye el diseño con IA.', reason: 'plan' }, { status: 403 })
  }
  const body = (await req.json().catch(() => ({}))) as { brief?: unknown }
  const brief = typeof body.brief === 'string' ? body.brief.trim() : ''
  if (brief.length < 5) return NextResponse.json({ error: 'Describe cómo quieres que se vea tu sitio.' }, { status: 400 })

  const plan = await aiPlanLimit(tenantId)
  if (!plan.ok) return aiFail(plan.reason)

  const db = getAdminDb(tenantId)
  const [markets, store, active] = await Promise.all([
    listMarkets(db, tenantId).catch(() => []), getStoreEmailSettings(db).catch(() => null), getActiveTheme(db).catch(() => null),
  ])
  const current = active ? {
    color_primary: active.color_primary, color_cream: active.color_cream, color_text: active.color_text,
    font_display: active.font_display, font_body: active.font_body,
  } : undefined
  const r = await runAITask<Record<string, string>>(
    buildAIContext(tenantId, { email: adminUser.email, role: adminUser.role }, plan.monthlyLimit),
    themeProposalTask({ brief, current, storeName: store?.store_name ?? undefined, locale: storeDefaultLocale(markets) }),
  )
  if ('reason' in r) return aiFail(r.reason)
  const proposal = normalizeThemeProposal(r.data ?? {})
  if (!proposal) return aiFail('invalid_output')
  return NextResponse.json({ proposal, aiGenerated: true })
}
