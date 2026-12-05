/**
 * HU-223 · Sugerencia de textos para un bloque del Constructor (CU-IA-02).
 * Humano en el circuito: devuelve una SUGERENCIA de textos (sin enlaces,
 * imágenes ni ajustes); el comerciante la revisa en el formulario del bloque y
 * la guarda (en borrador si la sección está publicada).
 *   POST { sectionType, brief, current?, tone?, pageLabel? } → { suggestion, model }
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { userCanAccess } from '@/lib/roles'
import { getAdminDb } from '@/lib/admin-db'
import { aiConfigured, aiPlanLimit, buildAIContext } from '@/lib/ai-context'
import { aiFail } from '@/lib/ai-messages'
import { runAITask, blockCopyTask, PRODUCT_COPY_TONES, listMarkets, storeDefaultLocale, getStoreEmailSettings, type ProductCopyTone } from '@merkiai/database'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const adminUser = await getAdminUser()
  if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  if (!userCanAccess(adminUser, 'contenido')) return NextResponse.json({ error: 'No autorizado' }, { status: 403 })
  if (!aiConfigured()) return aiFail('disabled')

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const sectionType = typeof body.sectionType === 'string' ? body.sectionType : ''
  const brief = typeof body.brief === 'string' ? body.brief.trim() : ''
  if (brief.length < 5) return NextResponse.json({ error: 'Cuéntale a la IA qué quieres comunicar en este bloque.' }, { status: 400 })
  const tone = typeof body.tone === 'string' && body.tone in PRODUCT_COPY_TONES ? PRODUCT_COPY_TONES[body.tone as ProductCopyTone] : undefined
  const current = body.current && typeof body.current === 'object' ? (body.current as Record<string, unknown>) : undefined

  const tenantId = adminUser.tenantId
  const plan = await aiPlanLimit(tenantId)
  if (!plan.ok) return aiFail(plan.reason)

  const db = getAdminDb(tenantId)
  const [markets, store] = await Promise.all([listMarkets(db, tenantId).catch(() => []), getStoreEmailSettings(db).catch(() => null)])
  const task = blockCopyTask({
    sectionType, brief, current, tone, locale: storeDefaultLocale(markets),
    storeName: store?.store_name ?? undefined,
    pageLabel: typeof body.pageLabel === 'string' ? body.pageLabel : undefined,
  })
  if (!task) return NextResponse.json({ error: 'Este bloque no tiene textos que la IA pueda redactar.' }, { status: 400 })

  const r = await runAITask<Record<string, string>>(buildAIContext(tenantId, { email: adminUser.email, role: adminUser.role }, plan.monthlyLimit), task)
  if ('reason' in r) return aiFail(r.reason)
  return NextResponse.json({ suggestion: r.data ?? {}, model: r.model, aiGenerated: true })
}
