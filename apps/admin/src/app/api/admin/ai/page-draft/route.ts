/**
 * HU-224a · «Vestir la web»: crea una PÁGINA EN BORRADOR a partir de un encargo
 * (CU-IA-02). Función del plan `ai_design` (monetizada). La IA propone bloques
 * de una lista cerrada con sus textos; el servidor valida, arma un paquete de
 * página (HU-255) y lo importa como página nueva sin publicar (`enabled=false`).
 *   POST { brief, label?, tone? } → { page: { key, slug, label }, sections }
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { userCanAccess } from '@/lib/roles'
import { getAdminDb } from '@/lib/admin-db'
import { recordPageRevision } from '@/lib/page-revisions'
import { aiConfigured, aiPlanLimit, buildAIContext } from '@/lib/ai-context'
import { aiFail } from '@/lib/ai-messages'
import { getTenantEntitlements, resolveFeature, FEATURES } from '@/lib/entitlements'
import {
  runAITask, pageDraftTask, aiPageToPackage, slugFromLabel, storeContentFlags, importPagePackage, logAudit,
  PRODUCT_COPY_TONES, listMarkets, storeDefaultLocale, getStoreEmailSettings, type PageDraftRaw, type ProductCopyTone,
} from '@merkiai/database'

export const dynamic = 'force-dynamic'
export const maxDuration = 90

export async function POST(req: NextRequest) {
  const adminUser = await getAdminUser()
  if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  if (!userCanAccess(adminUser, 'contenido')) return NextResponse.json({ error: 'No autorizado' }, { status: 403 })
  if (!aiConfigured()) return aiFail('disabled')

  const tenantId = adminUser.tenantId
  // Función del plan: sin control plane (desarrollo) se permite; con plan, debe incluir «Diseño por IA».
  const { entitlements } = await getTenantEntitlements(tenantId)
  if (entitlements && !resolveFeature(entitlements, FEATURES.AI_DESIGN)) {
    return NextResponse.json({ error: 'Tu plan no incluye el diseño de páginas con IA.', reason: 'plan' }, { status: 403 })
  }

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const brief = typeof body.brief === 'string' ? body.brief.trim() : ''
  if (brief.length < 15) return NextResponse.json({ error: 'Describe la página con un poco más de detalle (qué quieres contar y a quién).' }, { status: 400 })
  const tone = typeof body.tone === 'string' && body.tone in PRODUCT_COPY_TONES ? PRODUCT_COPY_TONES[body.tone as ProductCopyTone] : undefined

  const plan = await aiPlanLimit(tenantId)
  if (!plan.ok) return aiFail(plan.reason)

  const db = getAdminDb(tenantId)
  const [markets, store, flags] = await Promise.all([
    listMarkets(db, tenantId).catch(() => []), getStoreEmailSettings(db).catch(() => null), storeContentFlags(db),
  ])
  const r = await runAITask<PageDraftRaw>(
    buildAIContext(tenantId, { email: adminUser.email, role: adminUser.role }, plan.monthlyLimit),
    pageDraftTask({ brief, tone, locale: storeDefaultLocale(markets), storeName: store?.store_name ?? undefined, ...flags }),
  )
  if ('reason' in r) return aiFail(r.reason)

  const pkg = aiPageToPackage(r.data!, flags)
  if (!pkg.sections.length) return aiFail('invalid_output')
  const label = (typeof body.label === 'string' && body.label.trim()) ? body.label.trim().slice(0, 60) : String(pkg.page.label ?? 'Página')
  const base = slugFromLabel(label)

  // Página nueva en borrador; si el slug existe, prueba con sufijo.
  for (let i = 0; i < 5; i++) {
    const slug = i === 0 ? base : `${base}-${i + 1}`
    try {
      const page = await importPagePackage(pkg, db, { key: slug, slug, label })
      await recordPageRevision(db, adminUser, { pageKey: slug }, 'import').catch(() => undefined)
      await logAudit(db, {
        tenantId, actorEmail: adminUser.email, actorRole: adminUser.role, action: 'ai.page_draft', entity: 'page', entityId: slug,
        summary: `Página «${label}» creada en borrador con IA (${pkg.sections.length} bloques)`, metadata: { model: r.model, blocks: pkg.sections.map((s) => s.section_type) },
      })
      return NextResponse.json({ page: { key: page.key ?? slug, slug, label }, sections: pkg.sections.length, aiGenerated: true }, { status: 201 })
    } catch (e) {
      if (!/duplicate|unique|exists/i.test(e instanceof Error ? e.message : '')) {
        return NextResponse.json({ error: 'No se pudo crear la página.' }, { status: 500 })
      }
    }
  }
  return NextResponse.json({ error: 'Ya existen páginas con ese nombre. Usa otro nombre.' }, { status: 409 })
}
