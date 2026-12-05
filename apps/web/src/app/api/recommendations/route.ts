/**
 * GET /api/recommendations?productId= — HU-140 · recomendaciones para el visitante.
 * Personalizadas solo con consentimiento de analítica (sesión `mk_sid`); sin él,
 * populares (arranque en frío). Cada ítem trae su porqué y el grupo A/B.
 */
import { NextRequest, NextResponse } from 'next/server'
import { recommend, recommendationCards, isValidSessionId, findCustomerIdByStackId, localizeProductPrices } from '@merkiai/database'
import { getMachineDb } from '@/lib/machine-db'
import { getRequestCatalogDb } from '@/lib/tenant-db'
import { resolveTenant } from '@/lib/tenant-context'
import { getApiPricing } from '@/lib/request-pricing'
import { stackServerApp } from '@/stack'
import { parseConsent, allows } from '@/lib/consent'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    const { tenantId } = await resolveTenant()
    const productId = Number(req.nextUrl.searchParams.get('productId')) || null
    const consent = allows(parseConsent(req.cookies.get('mk_consent')?.value), 'analytics')
    const sid = consent ? req.cookies.get('mk_sid')?.value : undefined
    const machine = getMachineDb(tenantId)
    const user = consent ? await stackServerApp.getUser().catch(() => null) : null
    const customerId = user ? await findCustomerIdByStackId(user.id, machine, tenantId).catch(() => null) : null
    const { arm, items } = await recommend(machine, tenantId, { sessionId: isValidSessionId(sid) ? sid : null, customerId, productId, limit: 8 })
    const cards = await recommendationCards(await getRequestCatalogDb(), items.map((i) => i.productId))
    const reasonOf = new Map(items.map((i) => [i.productId, i.reason]))
    const priced = localizeProductPrices(cards, await getApiPricing(tenantId))
    return NextResponse.json({ arm, items: priced.map((c) => ({ ...c, reason: reasonOf.get(c.id) })) }, { headers: { 'cache-control': 'private, no-store' } })
  } catch {
    return NextResponse.json({ arm: 'popular', items: [] })
  }
}
