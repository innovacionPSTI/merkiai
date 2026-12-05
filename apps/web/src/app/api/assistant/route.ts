/**
 * POST /api/assistant — HU-138a · asistente de compra (solo lectura, CU-IA-04).
 *   Body: { message, history?: [{ role, text }], locale? }
 *   → { ok: true, answer, products, followUp } | { ok: false, fallback: true, products, searchUrl }
 *
 * Controles: tienda/plan/interruptor (assistantEnabled), límite distribuido por
 * IP (8/min, bloqueo 15 min), bloqueo por abuso del actor (HU-477), cupo mensual,
 * tubería única de IA, herramientas solo de lectura (HU-472) y respuesta anclada
 * al catálogo (precios y stock salen de la base, no del modelo).
 */
import { NextRequest, NextResponse } from 'next/server'
import {
  runAssistant, sanitizeHistory, aiActorHash, checkRateLimit, getStoreConfig, recentViewedProductIds,
  isValidSessionId, localizeProductPrices, priceIn, type CatalogCard, type AssistantAction,
} from '@merkiai/database'
import { normalizeLocale } from '@merkiai/i18n'
import { getMachineDb } from '@/lib/machine-db'
import { getRequestCatalogDb } from '@/lib/tenant-db'
import { resolveTenant } from '@/lib/tenant-context'
import { getApiPricing } from '@/lib/request-pricing'
import { semanticProductIds } from '@/lib/semantic-search'
import { assistantEnabled, buildBuyerAIContext, monthlyAILimit, actorBlocked } from '@/lib/assistant-server'

export const dynamic = 'force-dynamic'

type Card = { id: number; slug: string; name: string; image_url: string | null; min_price: number | null; in_stock: boolean }

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { message?: unknown; history?: unknown; locale?: unknown }
  const message = typeof body.message === 'string' ? body.message.replace(/\s+/g, ' ').trim().slice(0, 1000) : ''
  if (message.length < 2) return NextResponse.json({ error: 'empty' }, { status: 400 })

  let tenantId: string
  let entitlements
  try { ({ tenantId, entitlements } = await resolveTenant()) } catch { return NextResponse.json({ error: 'unavailable' }, { status: 503 }) }
  const machine = getMachineDb(tenantId)
  const config = await getStoreConfig(machine, tenantId).catch(() => null)
  if (!assistantEnabled(config, entitlements)) return NextResponse.json({ error: 'disabled' }, { status: 404 })

  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  const sid = req.cookies.get('mk_sid')?.value
  const actorHash = aiActorHash(tenantId, isValidSessionId(sid) ? `sid:${sid}` : `ip:${ip}`)
  const rl = await checkRateLimit(machine, { tenantId, bucket: 'assistant', ident: ip, windowSecs: 60, max: 8, lockSecs: 900 }).catch(() => ({ allowed: true }))
  if (!rl.allowed || actorBlocked(`${tenantId}:${actorHash}`)) return NextResponse.json({ error: 'rate_limited' }, { status: 429 })

  const catalog = await getRequestCatalogDb()
  const locale = normalizeLocale(typeof body.locale === 'string' ? body.locale : null) ?? 'es-CO'
  const recent = isValidSessionId(sid) ? await recentViewedProductIds(machine, tenantId, sid, 5) : []
  const result = await runAssistant(
    buildBuyerAIContext(machine, tenantId, actorHash, monthlyAILimit(entitlements)),
    { tenantId, db: catalog, actor: actorHash, role: 'buyer' },
    { semanticIds: (q) => semanticProductIds(catalog, tenantId, q) },
    { message, history: sanitizeHistory(body.history), locale, storeName: config?.store_name ?? undefined, recentProductIds: recent },
  )

  const pricing = await getApiPricing(tenantId, locale)
  const cards = (list: CatalogCard[]): Card[] => localizeProductPrices(
    list.map((c) => ({ id: c.id, slug: c.slug, name: c.name, image_url: c.imageUrl, min_price: c.minPrice, in_stock: c.inStock })), pricing,
  )
  if (!result.ok) {
    return NextResponse.json({ ok: false, fallback: true, reason: result.reason === 'quota_exhausted' || result.reason === 'rate_limited' ? result.reason : 'unavailable', products: cards(result.products), searchUrl: `/shop?q=${encodeURIComponent(message.slice(0, 100))}` })
  }
  // HU-138b · acción propuesta: precios en la moneda de la visita; nada se ejecuta aquí
  // (el comprador confirma en la interfaz y el checkout recalcula todo en el servidor).
  const action = localizeAction(result.action, pricing)
  return NextResponse.json({ ok: true, ai: true, answer: result.answer, followUp: result.followUp, products: cards(result.products), ...(action ? { action } : {}) })
}

function localizeAction(a: AssistantAction | undefined, pricing: Awaited<ReturnType<typeof getApiPricing>>) {
  if (!a) return null
  if (a.type === 'checkout') return a
  const variants = a.variants
    .map((v) => ({ ...v, price: priceIn(pricing, { basePrice: v.price, variantId: v.id, productId: a.productId }) }))
    .filter((v): v is typeof v & { price: number } => v.price != null)
  if (!variants.some((v) => v.available)) return null
  return { ...a, variants, currency: pricing.currency, suggestedVariantId: variants.some((v) => v.id === a.suggestedVariantId) ? a.suggestedVariantId : null }
}
