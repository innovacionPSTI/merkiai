/**
 * E6 · HU-164 · Pipeline único y autoritativo del total del pedido.
 *
 * El checkout resuelve los datos (precios de la BD, promociones, cupón, VIP,
 * envío, impuestos, saldo) y este módulo hace TODA la aritmética en un orden
 * fijo y documentado:
 *
 *   1. subtotal (precios del servidor)
 *   2. − descuentos: promociones → precio VIP → cupón   (nunca por debajo de 0)
 *   3. + envío                                          (= base gravable)
 *   4. impuestos (incluidos → se discriminan; agregados → suman)
 *   5. − valor guardado: tarjeta de regalo → saldo a favor  (= lo que cobra la pasarela)
 *
 * Es PURO: no consulta nada ni decide quién tiene derecho a qué; recibe los
 * montos ya validados por cada regla y devuelve el total y el desglose para la
 * UI, el correo, el pedido (`discount_detail`) y la factura.
 */

export interface PricingDiscounts {
  promotions?: Array<{ promotion_id: number; name: string; amount: number }>
  vip?: number
  coupon?: { code: string; amount: number } | null
}

export interface PricingInput {
  subtotal: number
  shipping: number
  discounts?: PricingDiscounts
  decimals?: number
}

export interface PreTaxTotals {
  subtotal: number
  shipping: number
  /** Descuento total efectivamente aplicado (promociones + VIP + cupón, con tope). */
  discount: number
  promotions: number
  vip: number
  coupon: number
  /** Base para impuestos: subtotal − descuentos + envío. */
  taxable: number
  /** Para `orders.discount_detail` (null si no hubo descuentos). */
  discountDetail: { promotions: Array<{ promotion_id: number; name: string; amount: number }>; coupon?: { code: string; amount: number }; vip?: number; manual: 0 } | null
  couponCode: string | null
}

const round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d
const pos = (n: unknown) => (Number.isFinite(Number(n)) && Number(n) > 0 ? Number(n) : 0)

/** Pasos 1–3: subtotal, descuentos (con tope en el subtotal) y envío. PURA. */
export function preTaxTotals(input: PricingInput): PreTaxTotals {
  const d = input.decimals ?? 2
  const subtotal = round(pos(input.subtotal), d)
  const shipping = round(pos(input.shipping), d)
  const promosList = (input.discounts?.promotions ?? []).filter((p) => pos(p.amount) > 0)
  // Cada paso se topa con lo que queda: los descuentos nunca dejan el subtotal negativo
  // ni se comen el envío.
  let left = subtotal
  const take = (amount: number) => { const a = round(Math.min(left, pos(amount)), d); left = round(left - a, d); return a }
  const promotions = take(promosList.reduce((n, p) => n + pos(p.amount), 0))
  const vip = take(pos(input.discounts?.vip))
  const couponIn = input.discounts?.coupon && pos(input.discounts.coupon.amount) > 0 ? input.discounts.coupon : null
  const coupon = couponIn ? take(couponIn.amount) : 0
  const discount = round(promotions + vip + coupon, d)
  const couponCode = coupon > 0 && couponIn ? couponIn.code.trim().slice(0, 60) : null
  return {
    subtotal, shipping, discount, promotions, vip, coupon,
    taxable: round(subtotal - discount + shipping, d),
    discountDetail: discount > 0
      ? { promotions: promosList, ...(couponCode ? { coupon: { code: couponCode, amount: coupon } } : {}), ...(vip > 0 ? { vip } : {}), manual: 0 }
      : null,
    couponCode,
  }
}

export interface FinalTotals extends PreTaxTotals {
  tax: number
  /** Total del pedido (con impuestos). */
  total: number
  giftCard: number
  storeCredit: number
  /** Lo que cobra la pasarela (total − valor guardado). */
  due: number
}

/**
 * Pasos 4–5: aplica el resultado de impuestos (`total` ya incluye o suma el
 * impuesto según el mercado) y el valor guardado, en ese orden y con tope. PURA.
 */
export function finalizeTotals(pre: PreTaxTotals, tax: { tax: number; total: number }, credit: { giftCard?: number; storeCredit?: number } = {}, decimals = 2): FinalTotals {
  const total = round(pos(tax.total), decimals)
  let left = total
  const take = (a: number) => { const v = round(Math.min(left, pos(a)), decimals); left = round(left - v, decimals); return v }
  const giftCard = take(pos(credit.giftCard))
  const storeCredit = take(pos(credit.storeCredit))
  return { ...pre, tax: round(pos(tax.tax), decimals), total, giftCard, storeCredit, due: left }
}

/** Desglose legible para la respuesta del checkout, el correo y la factura. PURA. */
export function pricingBreakdown(t: FinalTotals): Array<{ key: string; label: string; amount: number }> {
  const rows: Array<{ key: string; label: string; amount: number }> = [{ key: 'subtotal', label: 'Subtotal', amount: t.subtotal }]
  if (t.promotions) rows.push({ key: 'promotions', label: 'Promociones', amount: -t.promotions })
  if (t.vip) rows.push({ key: 'vip', label: 'Precio VIP', amount: -t.vip })
  if (t.coupon) rows.push({ key: 'coupon', label: `Cupón ${t.couponCode ?? ''}`.trim(), amount: -t.coupon })
  rows.push({ key: 'shipping', label: 'Envío', amount: t.shipping })
  if (t.tax) rows.push({ key: 'tax', label: 'Impuestos', amount: t.tax })
  rows.push({ key: 'total', label: 'Total', amount: t.total })
  if (t.giftCard) rows.push({ key: 'gift_card', label: 'Tarjeta de regalo', amount: -t.giftCard })
  if (t.storeCredit) rows.push({ key: 'store_credit', label: 'Saldo a favor', amount: -t.storeCredit })
  if (t.giftCard || t.storeCredit) rows.push({ key: 'due', label: 'A pagar', amount: t.due })
  return rows
}
