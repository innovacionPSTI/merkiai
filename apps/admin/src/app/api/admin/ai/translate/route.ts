/**
 * HU-118 · Traducción con IA (CU-IA-01, tarea `translate`).
 * Devuelve un BORRADOR para el editor de traducciones: nada se guarda hasta que
 * el editor lo revisa y pulsa «Guardar traducción» (AC-2). Usa el proveedor de
 * IA activo con los mismos controles (cupo, guardrails, registro) (AC-3).
 *   POST { type, locale, fields: { campo: textoOriginal } } → { translation, model }
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { userCanAccess } from '@/lib/roles'
import { getAdminDb } from '@/lib/admin-db'
import { aiConfigured, aiPlanLimit, buildAIContext } from '@/lib/ai-context'
import { aiFail } from '@/lib/ai-messages'
import { runAITask, translateTask, listMarkets, storeDefaultLocale, enabledLocales, getStoreEmailSettings, slugifyTranslation } from '@merkiai/database'

export const dynamic = 'force-dynamic'

const CONTEXT: Record<string, string> = {
  product: 'ficha de producto', category: 'categoría de la tienda', blog_post: 'entrada del blog',
  page: 'página del sitio', section: 'bloque de una página', item: 'elemento de un bloque',
}

export async function POST(req: NextRequest) {
  const adminUser = await getAdminUser()
  if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  if (!userCanAccess(adminUser, 'contenido')) return NextResponse.json({ error: 'No autorizado' }, { status: 403 })
  if (!aiConfigured()) return aiFail('disabled')

  const body = (await req.json().catch(() => ({}))) as { type?: unknown; locale?: unknown; fields?: unknown }
  const type = typeof body.type === 'string' && body.type in CONTEXT ? body.type : null
  const locale = typeof body.locale === 'string' ? body.locale : ''
  const raw = body.fields && typeof body.fields === 'object' && !Array.isArray(body.fields) ? (body.fields as Record<string, unknown>) : {}
  const fields = Object.fromEntries(Object.entries(raw).filter(([k, v]) => /^[a-z_]{1,40}$/.test(k) && typeof v === 'string').slice(0, 20)) as Record<string, string>
  if (!type) return NextResponse.json({ error: 'Tipo de contenido inválido.' }, { status: 400 })

  const tenantId = adminUser.tenantId
  const db = getAdminDb(tenantId)
  const markets = await listMarkets(db, tenantId).catch(() => [])
  const source = storeDefaultLocale(markets)
  if (locale === source || !(enabledLocales(markets) as string[]).includes(locale)) return NextResponse.json({ error: 'Ese idioma no está publicado en tu tienda.' }, { status: 400 })

  const plan = await aiPlanLimit(tenantId)
  if (!plan.ok) return aiFail(plan.reason)
  const store = await getStoreEmailSettings(db).catch(() => null)
  const task = translateTask({ fields, sourceLocale: source, targetLocale: locale, storeName: store?.store_name ?? undefined, context: CONTEXT[type] })
  if (!task) return NextResponse.json({ error: 'No hay texto para traducir o es demasiado largo (máx. 12.000 caracteres); tradúcelo por partes o con CSV.' }, { status: 400 })

  const r = await runAITask<Record<string, string>>(buildAIContext(tenantId, { email: adminUser.email, role: adminUser.role }, plan.monthlyLimit), task)
  if ('reason' in r) return aiFail(r.reason)
  const translation = { ...(r.data ?? {}) }
  // El enlace se deriva del nombre/título traducido (nunca lo inventa el modelo).
  if ('slug' in raw) {
    const slug = slugifyTranslation(translation.name ?? translation.title ?? translation.label)
    if (slug) translation.slug = slug
  }
  return NextResponse.json({ translation, model: r.model, aiGenerated: true })
}
