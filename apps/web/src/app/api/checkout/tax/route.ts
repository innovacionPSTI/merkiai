/**
 * HU-149 · Vista previa del impuesto del checkout con las reglas por clase de
 * producto y destino. Solo informa: el cobro lo recalcula POST /api/checkout.
 *   POST { items: [{ variant_id, qty, price }], shipping, discount, country, region } → { tax, total, breakdown }
 */
import { NextRequest, NextResponse } from 'next/server'
import { getTaxSetup, getVariantTaxClasses, computeOrderTaxes, checkRateLimit } from '@merkiai/database'
import { currencyDecimals } from '@merkiai/i18n'
import { resolveTenant } from '@/lib/tenant-context'
import { getMachineDb } from '@/lib/machine-db'
import { getApiPricing } from '@/lib/request-pricing'

export const dynamic = 'force-dynamic'
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0)

export async function POST(req: NextRequest) {
  try {
    const { tenantId } = await resolveTenant()
    const db = getMachineDb(tenantId)
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
    const rl = await checkRateLimit(db, { tenantId, bucket: 'checkout.tax', ident: ip, windowSecs: 60, max: 60, lockSecs: 60 }).catch(() => ({ allowed: true }))
    if (!rl.allowed) return NextResponse.json({ error: 'Demasiadas solicitudes' }, { status: 429 })
    const setup = await getTaxSetup(db, tenantId)
    if (!setup.active) return NextResponse.json({ active: false })
    const body = (await req.json().catch(() => ({}))) as { items?: unknown; shipping?: unknown; discount?: unknown; country?: unknown; region?: unknown }
    const items = (Array.isArray(body.items) ? body.items : []).slice(0, 100).map((i) => i as { variant_id?: unknown; qty?: unknown; price?: unknown })
      .map((i) => ({ variantId: Number(i.variant_id) || 0, amount: num(i.price) * num(i.qty) }))
    const classes = await getVariantTaxClasses(db, items.map((i) => i.variantId).filter((v) => v > 0))
    const pricing = await getApiPricing(tenantId)
    const r = computeOrderTaxes({
      lines: items.map((i) => ({ amount: i.amount, taxClassId: classes.get(i.variantId) ?? null })),
      shipping: num(body.shipping), discount: num(body.discount),
      destination: { country: typeof body.country === 'string' ? body.country.slice(0, 2) : 'CO', region: typeof body.region === 'string' ? body.region.slice(0, 60) : null },
      rules: setup.rules, defaultClassId: setup.defaultClassId,
      pricesIncludeTax: pricing.market?.tax_included ?? true, decimals: currencyDecimals(pricing.currency),
    })
    return NextResponse.json({ active: true, tax: r.tax, total: r.total, breakdown: r.breakdown })
  } catch {
    return NextResponse.json({ active: false })
  }
}
