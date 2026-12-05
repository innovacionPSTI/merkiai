/**
 * IA-01 · Sugerencia de descripción y textos SEO de un producto (CU-IA-01).
 *
 * Humano en el circuito: devuelve una SUGERENCIA; nada se guarda hasta que el
 * comerciante la revisa y guarda el producto. Pasa por la tubería única de IA
 * (guardrails, cupo por plan, límite por usuario, validación de salida, registro).
 *   POST { name, category?, options?, notes?, tone? } → { suggestion, model } | { error, reason }
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { userCanAccess } from '@/lib/roles'
import { getAdminDb } from '@/lib/admin-db'
import { aiConfigured, aiPlanLimit, buildAIContext } from '@/lib/ai-context'
import { aiFail as fail } from '@/lib/ai-messages'
import {
  runAITask, productCopyTask, buildProductAttributes, fitProductCopy,
  PRODUCT_COPY_TONES, type ProductCopy, type ProductCopyTone,
  listMarkets, storeDefaultLocale, getStoreEmailSettings,
} from '@merkiai/database'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const adminUser = await getAdminUser()
  if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  if (!userCanAccess(adminUser, 'productos')) return NextResponse.json({ error: 'No autorizado' }, { status: 403 })
  if (!aiConfigured()) return fail('disabled')

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  if (!name) return NextResponse.json({ error: 'Escribe el nombre del producto primero.' }, { status: 400 })
  const tone = typeof body.tone === 'string' && body.tone in PRODUCT_COPY_TONES ? (body.tone as ProductCopyTone) : undefined
  const options = body.options && typeof body.options === 'object' ? (body.options as Record<string, string[]>) : undefined

  const tenantId = adminUser.tenantId
  const plan = await aiPlanLimit(tenantId)
  if (!plan.ok) return fail(plan.reason)

  const db = getAdminDb(tenantId)
  const [markets, store] = await Promise.all([
    listMarkets(db, tenantId).catch(() => []),
    getStoreEmailSettings(db).catch(() => null),
  ])

  const ctx = buildAIContext(tenantId, { email: adminUser.email, role: adminUser.role }, plan.monthlyLimit)
  const r = await runAITask<ProductCopy>(ctx, productCopyTask({
    attributes: buildProductAttributes({ name, category: body.category as string, options, notes: body.notes as string }),
    tone: tone ? PRODUCT_COPY_TONES[tone] : undefined,
    locale: storeDefaultLocale(markets),
    storeName: store?.store_name ?? undefined,
  }))
  if ('reason' in r) return fail(r.reason)
  return NextResponse.json({ suggestion: fitProductCopy(r.data!), model: r.model, aiGenerated: true })
}
