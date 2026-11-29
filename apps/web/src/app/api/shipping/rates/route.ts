import { amountIn } from '@merkiai/database'
import { getApiPricing } from '@/lib/request-pricing'
import { NextRequest, NextResponse } from 'next/server'
import { getShippingConfig } from '@merkiai/database'
import { getShippingProvider, calculateParcel, applyHandlingFee } from '@/lib/shipping'
import type { ShippingAddress, ParcelItem } from '@/lib/shipping'
import { getStoreContext } from '@/lib/store-context'
import { humanizeShippingError } from '@/lib/shipping/rate-errors'

// Skydropx PRO exige un valor declarado mínimo para cotizar (insurance/aduana).
const SKYDROPX_MIN_DECLARED = 10000

export async function POST(req: NextRequest) {
  try {
    const { address, items } = await req.json()

    const shippingAddress: ShippingAddress = {
      name:         address.name,
      street1:      address.street,
      postal_code:  address.postal_code ?? '',
      area_level1:  address.department,
      area_level2:  address.city,
      country_code: 'CO',
      phone:        address.phone,
      email:        address.email,
      reference:    address.reference,
    }

    const parcel = calculateParcel(items as ParcelItem[])

    // Las transportadoras rechazan peso 0 (todos los servicios salen
    // 'not_applicable'). Si el peso calculado es 0/NaN (ítems sin peso
    // configurado o datos incompletos), se usa un mínimo cotizable.
    const MIN_PARCEL_WEIGHT_KG = 1
    if (!Number.isFinite(parcel.weight) || parcel.weight <= 0) {
      parcel.weight = MIN_PARCEL_WEIGHT_KG
    }

    // Valor declarado que exige Skydropx PRO — suma de (precio × qty), con un
    // piso igual al mínimo de Skydropx (evita el 422 "declared_amount" en pedidos
    // de muy bajo valor; el valor declarado es solo para seguro/aduana del envío).
    const rawDeclared = items.reduce(
      (sum: number, i: { price?: number; qty: number }) => sum + (i.price ?? 0) * i.qty,
      0
    )
    parcel.declaredAmount = Math.max(rawDeclared, SKYDROPX_MIN_DECLARED)

    // Factory reads provider + credentials from shipping_config in the DB
    // HU-179 AC-3: las líneas con variante permiten cotizar desde la sede que despacharía.
    const lines = (Array.isArray(items) ? items : [])
      .map((i: { variant_id?: unknown; qty?: unknown }) => ({ variant_id: Number(i.variant_id), qty: Number(i.qty) }))
      .filter((l: { variant_id: number; qty: number }) => Number.isFinite(l.variant_id) && l.variant_id > 0 && l.qty > 0)
    const provider = await getShippingProvider(lines.length ? { lines, dest: { city: address.city, department: address.department } } : undefined)
    let rates = await provider.getRates(shippingAddress, parcel)

    // Cargo adicional (fijo + %) solo sobre tarifas de transportadora (HU-280).
    if (provider.name !== 'fixed') {
      const ctx = await getStoreContext()
      const cfg = await getShippingConfig(ctx.db, ctx.tenantId).catch(() => null)
      if (cfg) rates = applyHandlingFee(rates, cfg.handling_fee_fixed, cfg.handling_fee_percent)
    }

    // HU-467 · tarifas en la moneda del mercado de la visita.
    const pricing = await getApiPricing((await getStoreContext()).tenantId)
    if (pricing.converting) rates = rates.map((r) => ({ ...r, total_price: amountIn(pricing, r.total_price) ?? r.total_price }))

    return NextResponse.json({
      provider: provider.name,
      rates,
    })
  } catch (err) {
    console.error('[api/shipping/rates]', err)
    const { message, status } = humanizeShippingError(err)
    return NextResponse.json({ error: message }, { status })
  }
}
