import { NextRequest, NextResponse } from 'next/server'
import { UTM_COOKIE } from '@merkiai/database/attribution'
import { hydrateManagedPayment, gatewayMethod } from '@/lib/merkiai-pagos'
import { priceIn, amountIn, computeTax, providerSupportsCurrency, promotionsForCurrency, couponForCurrency, storedValueUsable, preTaxTotals, finalizeTotals, pricingBreakdown } from '@merkiai/database'
import { getApiPricing } from '@/lib/request-pricing'
import { createOrder, resolveActivePayment, gatewayFromInstance, getStockForVariants, TuCompraGateway, ensureCustomer, listActivePromotions, computePromotions, getGiftCardByCode, getStoreCreditBalance, computeRedemption, redeemStoreValue, refundStoreValue, applyStockForOrder, getBundlesByIds, expandBundleLines, getCouponByCode, validateCoupon, getShippingConfig, reportError, findCustomerIdForUser, findCustomerIdByStackId, safeLog, markCartRecovered, getStoreConfig, listPickupPoints, pickupAvailability, saveCheckoutAddressIfNew, getVariantPrices, getVariantPricesWithCategory, patchOrderById, clearRedemptionIdempotency, setOrderAttribution, resolveAttribution, parseUtmCookie, normalizeOrderBilling, setOrderMessagingOptIn, getActiveMessagingChannel, recordConsent, getTaxSetup, getVariantTaxClasses, computeOrderTaxes, type TaxBreakdownEntry } from '@merkiai/database'
import { storeCountries } from '@/lib/store-countries'
import { getLocaleConfig } from '@/lib/request-locale'
import { normalizeLocale, currencyDecimals } from '@merkiai/i18n'
import { sanitizeCheckoutAddress, pickupShippingAddress } from '@/lib/shipping-address'
import { stackServerApp } from '@/stack'
import { canonicalSiteUrl } from '@/lib/base-url'
import { resolveTenant } from '@/lib/tenant-context';
import { resolveFeature, FEATURES } from '@merkiai/tenancy'
import { getMachineDb } from '@/lib/machine-db'
import { findLockedVariants, computeVipMemberDiscount } from '@/lib/vip-access'

// ── Rate limiting (best-effort, per-instance) ──────────────────────────────────
// Allows MAX_REQUESTS per IP within WINDOW_MS. In Vercel's serverless model
// each function instance maintains its own in-memory store; this provides
// basic DoS protection. For production-grade limiting use @upstash/ratelimit.
const WINDOW_MS      = 60_000  // 1 minute
const MAX_REQUESTS   = 10      // max checkout attempts per IP per window

type RateLimitEntry = { count: number; resetAt: number }
const rateLimitStore = new Map<string, RateLimitEntry>()

function isRateLimited(ip: string): boolean {
  const now = Date.now()
  const entry = rateLimitStore.get(ip)
  if (!entry || now > entry.resetAt) {
    rateLimitStore.set(ip, { count: 1, resetAt: now + WINDOW_MS })
    return false
  }
  entry.count++
  return entry.count > MAX_REQUESTS
}

/**
 * Auto-guarda la dirección de envío en customer_addresses para el usuario logueado.
 * Se llama silenciosamente después de crear la orden — nunca bloquea el checkout.
 */
async function saveAddressForUser(
  stackUserId: string,
  userEmail: string,
  shipping: { name: string; phone: string | null; address: string; city: string; department: string | null; postal_code: string | null; country?: string; neighborhood?: string | null; phone_e164?: string | null },
  tenantId: string,
) {
  try {
    // HU-227: cliente de máquina acotado por RLS al tenant (antes service-role):
    // el lookup del cliente por stack_id/email ya no puede cruzar tiendas.
    const supabase = getMachineDb(tenantId)

    const customerId = await findCustomerIdForUser({ stackId: stackUserId, email: userEmail }, supabase, tenantId)
    if (!customerId) return
    await saveCheckoutAddressIfNew(customerId, tenantId, shipping, supabase)
  } catch {
    // Non-critical — never block the checkout
  }
}

export async function POST(req: NextRequest) {
  // Rate limiting
  const ip =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    req.headers.get('x-real-ip') ??
    'unknown'

  if (isRateLimited(ip)) {
    return NextResponse.json(
      { error: 'Demasiadas solicitudes. Intenta de nuevo en un minuto.' },
      {
        status: 429,
        headers: {
          'Retry-After': '60',
          'X-RateLimit-Limit': String(MAX_REQUESTS),
          'X-RateLimit-Window': String(WINDOW_MS / 1000),
        },
      },
    )
  }

  // HU-298 · estado de compensación: si el crédito ya se consumió y la creación
  // del pedido falla, el catch revierte (reverso) para no perder valor.
  let redeemState: { tenantId: string; giftCardId: number | null; giftCardAmount: number; customerId: string | null; storeCreditAmount: number; idempotencyKey: string | null } | null = null
  let orderWasCreated = false

  try {
    const body = await req.json()

    const {
      email,
      name,
      phone,
      address,
      items,
      subtotal,
      shipping_cost,
      total,
      // payment_method del cliente se ignora a propósito: la pasarela se deriva
      // del servidor (active_provider) por seguridad.
      discount,
      coupon_code,
      shipping_rate,
      // Datos del medio de pago Tu Compra (modalidad integrador, elegidos en el checkout)
      tucompra,
      // HU-148 · pago con gift card / saldo a favor
      gift_card_code,
      use_store_credit,
      // HU-298 · clave de intento (idempotencia del canje): el cliente envía una
      // clave estable por intento de checkout y la reenvía en cada reintento.
      idempotency_key,
      // E28 · HU-465 · idioma del pedido (validado contra los idiomas publicados).
      locale: rawLocale,
      // HU-153 · el comprador autorizó avisos del pedido por WhatsApp/SMS.
      messaging_opt_in,
      // HU-110/181 · { method: 'shipping' | 'pickup', location_id? }
      fulfillment,
      // HU-166 · datos fiscales del comprador (factura con sus datos; si no, consumidor final)
      billing: rawBilling,
    } = body
    const redeemKey: string | null =
      typeof idempotency_key === 'string' && idempotency_key.length > 0 && idempotency_key.length <= 100
        ? idempotency_key
        : null

    // Extract carrier info from the rate the user selected
    let skydropx_rate_id: string | null = shipping_rate?.id ?? null
    let carrier_name: string | null = shipping_rate?.carrier_name ?? null

    const isPickup = fulfillment?.method === 'pickup'
    if (!email || !name || (!address && !isPickup) || !items?.length) {
      return NextResponse.json({ error: 'Datos incompletos' }, { status: 400 })
    }
    const billingCheck = normalizeOrderBilling(rawBilling)
    if ('error' in billingCheck) return NextResponse.json({ error: billingCheck.error }, { status: 400 })
    const billingOrderFields = billingCheck.value ? { billing: billingCheck.value } : {}

    // Tenant del pedido (resolución por host; siempre un tenantId). Necesario
    // antes del stock para expandir bundles por tenant (server-authoritative).
    const { tenantId, entitlements } = await resolveTenant()

    // HU-173 · gate del peldaño e-commerce (server-authoritative). Sin la feature
    // `ecommerce` la tienda es vitrina/catálogo: no se procesan pedidos. Default
    // true → cero regresión. La UI oculta el checkout; esta es la barrera dura.
    if (!resolveFeature(entitlements, FEATURES.ECOMMERCE)) {
      return NextResponse.json({ error: 'Esta tienda opera en modo catálogo; la compra en línea no está disponible.' }, { status: 403 })
    }

    // ── E28 · HU-468 · dirección por país (barrera server-side): país dentro de
    // los mercados de la tienda y reglas del país (CP, región, colonia, teléfono).
    // Colombia sin cambios de validación (AC-5).
    const allowedCountries = await storeCountries(tenantId)
    // ── HU-110/181 · retiro en tienda: sin dirección del comprador; el pedido lleva
    // la del punto de retiro (validado: tienda con retiro activo + ubicación habilitada).
    let pickupPoint: Awaited<ReturnType<typeof listPickupPoints>>[number] | null = null
    if (isPickup) {
      const pdb = getMachineDb(tenantId)
      const cfg = await getStoreConfig(pdb, tenantId).catch(() => null)
      const locationId = Number(fulfillment?.location_id)
      pickupPoint = cfg?.pickup_enabled ? (await listPickupPoints(pdb)).find((p) => p.id === locationId) ?? null : null
      if (!pickupPoint) return NextResponse.json({ error: 'El punto de retiro no está disponible.' }, { status: 400 })
      if (!phone || String(phone).replace(/\D/g, '').length < 7) return NextResponse.json({ error: 'Ingresa un teléfono de contacto.' }, { status: 400 })
    }
    const addrCheck = isPickup
      ? { ok: true as const, address: pickupShippingAddress(pickupPoint!, String(phone ?? ''), allowedCountries[0] ?? 'CO'), phoneE164: null }
      : sanitizeCheckoutAddress(address, phone, allowedCountries)
    if (!addrCheck.ok) return NextResponse.json({ error: addrCheck.error }, { status: 400 })
    const shippingAddr = addrCheck.address
    const fulfillmentFields = isPickup
      ? { fulfillment_method: 'pickup' as const, pickup_location_id: pickupPoint!.id }
      : {}
    const requestedLocale = normalizeLocale(typeof rawLocale === 'string' ? rawLocale : null)
    const orderLocale = requestedLocale && (await getLocaleConfig().catch(() => null))?.locales.includes(requestedLocale) ? requestedLocale : null
    // ── E28 · HU-467 · moneda del pedido = la del mercado de la visita (dominio o
    // idioma). Sin multimoneda es la base y nada cambia. Se fija aquí y no cambia.
    const pricing = await getApiPricing(tenantId, orderLocale ?? requestedLocale)
    const orderCurrency = pricing.currency

    // ── HU-168 Fase 2 · expandir líneas de BUNDLE a sus componentes. Guarded:
    // si no hay líneas de bundle, `orderItems` es la lista normal sin cambios.
    // Los componentes y el precio se leen de la BD (no se confía en el cliente).
    const rawItems = items as Array<{ variant_id?: number; qty: number; product_name?: string; variant_label?: string; price?: number; bundle_id?: number }>
    const bundleIds = [...new Set(rawItems.filter((i) => i.bundle_id).map((i) => i.bundle_id as number))]
    const mdbPricing = getMachineDb(tenantId)
    const bundleMap = new Map<number, { name: string; price: number; components: Array<{ variant_id: number; qty: number }> }>()
    let orderItems: Array<{ variant_id: number; qty: number; product_name: string; variant_label: string; price: number; tax_rate?: number }>
    if (bundleIds.length) {
      const bundleList = await getBundlesByIds(bundleIds, mdbPricing)
      for (const b of bundleList) bundleMap.set(b.id, { name: b.name, price: b.price, components: b.components })
      const compVariantIds = bundleList.flatMap((b) => b.components.map((c) => c.variant_id))
      const compRows = await getVariantPrices(compVariantIds, mdbPricing)
      // HU-467 · precios del kit y de sus componentes en la moneda del pedido.
      if (pricing.converting) {
        for (const [id, b] of bundleMap) {
          const p = amountIn(pricing, b.price)
          if (p == null) return NextResponse.json({ error: 'Uno o más productos no están disponibles en tu moneda.' }, { status: 409 })
          bundleMap.set(id, { ...b, price: p })
        }
      }
      const compPrice = new Map((compRows ?? []).map((r: any) => [r.id as number, priceIn(pricing, { basePrice: Number(r.price), variantId: r.id, productId: r.product_id }) ?? 0]))
      orderItems = expandBundleLines(rawItems, bundleMap, compPrice)
    } else {
      orderItems = rawItems
        .filter((i) => i.variant_id)
        .map((i) => ({ variant_id: i.variant_id as number, qty: i.qty, product_name: i.product_name ?? '', variant_label: i.variant_label ?? '', price: i.price ?? 0 }))
    }

    // ── HU-297 · PRICING AUTORITATIVO: el subtotal se recomputa desde los precios
    // ACTUALES de la BD (variantes para líneas normales, precio del bundle para
    // kits). Se ignora el `price`/`subtotal` que envía el cliente. Para pedidos
    // normales coincide con el del cliente; si un precio cambió, manda el servidor.
    const normalVariantIds = rawItems.filter((i) => !i.bundle_id && i.variant_id).map((i) => i.variant_id as number)
    const priceRows = await getVariantPrices(normalVariantIds, mdbPricing)
    // HU-467 · precio en la moneda del pedido (lista del mercado o tasa fija).
    const dbPrice = new Map<number, number>()
    for (const r of (priceRows ?? []) as Array<{ id: number; price: number; product_id: number }>) {
      const p = priceIn(pricing, { basePrice: Number(r.price), variantId: r.id, productId: r.product_id })
      if (p == null) return NextResponse.json({ error: 'Uno o más productos no están disponibles en tu moneda.' }, { status: 409 })
      dbPrice.set(r.id, p)
    }
    // Las líneas del pedido guardan el precio autoritativo (no el del cliente).
    orderItems = orderItems.map((i) => (dbPrice.has(i.variant_id) ? { ...i, price: dbPrice.get(i.variant_id)! } : i))
    let serverSubtotal = 0
    for (const it of rawItems) {
      const qty = Math.max(1, Math.floor(it.qty))
      if (it.bundle_id && bundleMap.has(it.bundle_id)) serverSubtotal += bundleMap.get(it.bundle_id)!.price * qty
      else if (it.variant_id) serverSubtotal += (dbPrice.get(it.variant_id) ?? 0) * qty
    }

    // ── HU-297 AC-4 · envío recomputado server-side. Envío gratis (si aplica por
    // config + subtotal) → 0; tarifa FIJA → la de la config (ignora el cliente);
    // transportadora → se respeta la tarifa seleccionada (cotizada por el server).
    let serverShipping = Math.max(0, Number(shipping_cost ?? 0))
    try {
      const sc = await getShippingConfig(mdbPricing, tenantId)
      // HU-467 · tarifa fija y mínimo de envío gratis en la moneda del pedido; la
      // transportadora cotiza en la moneda base, así que en otra moneda rige la fija.
      const fixedRate = amountIn(pricing, sc.fixed_rate) ?? 0
      const freeMin = amountIn(pricing, sc.free_shipping_min_amount) ?? Number.POSITIVE_INFINITY
      if (sc.free_shipping_enabled && serverSubtotal >= freeMin) serverShipping = 0
      else if (pricing.converting) { serverShipping = Math.max(0, fixedRate); skydropx_rate_id = null; carrier_name = null }
      else if (sc.provider === 'fixed') serverShipping = Math.max(0, Math.round(fixedRate))
      // HU-468 · la transportadora integrada cotiza solo en Colombia: fuera de CO
      // rige la tarifa estándar de la tienda.
      else if (shippingAddr.country !== 'CO') { serverShipping = Math.max(0, Math.round(sc.fixed_rate)); skydropx_rate_id = null; carrier_name = null }
      // 'skydropx'/transportadora: se mantiene la tarifa seleccionada (server-issued).
    } catch { /* fail-safe: conserva el valor recibido */ }
    // HU-110 · retiro en tienda: sin costo de envío ni transportadora.
    if (isPickup) { serverShipping = 0; skydropx_rate_id = null; carrier_name = null }

    // ── Validación de stock (Épica 9) sobre los ítems ya expandidos: rechazar si
    // falta stock y el producto no permite backorder. El servidor es la autoridad.
    const stockRows = await getStockForVariants(
      orderItems.map((i) => i.variant_id).filter((v): v is number => !!v),
    )
    const stockMap = new Map(stockRows.map((r) => [r.variant_id, r]))
    const insufficient = orderItems.filter((i) => {
      const s = stockMap.get(i.variant_id)
      if (!s) return false // variante no encontrada → no bloqueamos (defensivo)
      return !s.allow_backorder && s.stock < i.qty
    })
    if (insufficient.length) {
      return NextResponse.json(
        {
          error: 'Stock insuficiente para uno o más productos',
          items: insufficient.map((i) => ({
            variant_id: i.variant_id,
            product_name: i.product_name,
            available: stockMap.get(i.variant_id)?.stock ?? 0,
          })),
        },
        { status: 409 },
      )
    }

    // ── HU-181 · la sede de retiro debe tener disponible todo el carrito.
    if (isPickup && pickupPoint) {
      const avail = await pickupAvailability(getMachineDb(tenantId), orderItems
        .filter((i) => !!i.variant_id).map((i) => ({ variant_id: i.variant_id as number, qty: i.qty }))).catch(() => [])
      if (!avail.find((p) => p.id === pickupPoint!.id)?.available) {
        return NextResponse.json({ error: 'El punto de retiro elegido no tiene disponibles todos los productos. Elige otro o el envío a domicilio.' }, { status: 409 })
      }
    }

    // ── Gating VIP (HU-290 AC-4): revalidar acceso anticipado en el servidor.
    // Si algún ítem está bloqueado para este visitante (campaña VIP viva y no es
    // miembro del segmento), se rechaza el checkout — no se puede saltar por API.
    const lockedVariants = await findLockedVariants(
      tenantId,
      orderItems.map((i) => i.variant_id).filter((v): v is number => !!v),
    ).catch(() => [])
    if (lockedVariants.length) {
      return NextResponse.json(
        { error: 'Uno o más productos son de acceso anticipado VIP y aún no están disponibles para tu cuenta.', vip_locked: lockedVariants },
        { status: 403 },
      )
    }

    // ── HU-147: motor de promociones (autoridad del total en el servidor, AC-4).
    // Solo se activa si la tienda tiene promociones activas; si no, el flujo es
    // idéntico al anterior (sin promociones). El descuento se calcula desde los
    // precios ACTUALES del servidor, no desde lo que envía el cliente.
    const promoApplied: Array<{ promotion_id: number; name: string; amount: number }> = []
    try {
      const mdb = getMachineDb(tenantId)
      // HU-467 · en otra moneda solo aplican las promociones porcentuales.
      const activePromos = promotionsForCurrency(await listActivePromotions(mdb), pricing)
      if (activePromos.length > 0) {
        const vids = orderItems.map((i) => i.variant_id).filter((v): v is number => !!v)
        const vrows = await getVariantPricesWithCategory(vids, mdb)
        const priceMap = new Map<number, { price: number; product_id: number; category_id: number | null }>()
        for (const v of vrows) {
          priceMap.set(v.id, { price: dbPrice.get(v.id) ?? priceIn(pricing, { basePrice: Number(v.price), variantId: v.id, productId: v.product_id }) ?? 0, product_id: v.product_id, category_id: v.category_id })
        }
        const cartLines = orderItems
          .map((i) => {
            const m = priceMap.get(i.variant_id)
            return m ? { variant_id: i.variant_id, product_id: m.product_id, category_id: m.category_id, qty: i.qty, price: m.price } : null
          })
          .filter((l): l is NonNullable<typeof l> => l !== null)
        const result = computePromotions(cartLines, activePromos)
        promoApplied.push(...result.applied)
      }
    } catch {
      promoApplied.length = 0 // fail-open: una promo mal configurada no debe tumbar el checkout
    }

    // HU-293 · precio de campaña VIP: descuento server-side para el miembro
    // elegible dentro de la ventana (sin fuga para no-elegibles). Fail-open.
    let vipDiscount = 0
    // HU-467 · el precio de campaña VIP está en la moneda base: no aplica en otra.
    if (!pricing.converting) try {
      vipDiscount = await computeVipMemberDiscount(
        tenantId,
        orderItems.map((i) => ({ variant_id: i.variant_id, qty: i.qty })),
      )
    } catch {
      vipDiscount = 0
    }

    // ── HU-297 · cupón recomputado server-side desde `coupon_code` + el subtotal
    // AUTORITATIVO (no se confía en el `discount` del cliente). Inválido → 0.
    let serverCouponDiscount = 0
    if (coupon_code) {
      try {
        const rawCoupon = await getCouponByCode(String(coupon_code).trim(), mdbPricing)
        // HU-467 AC-6 · el cupón de monto fijo solo vale en su moneda.
        const coupon = rawCoupon ? couponForCurrency(rawCoupon, pricing) : null
        if (coupon) {
          const r = validateCoupon(coupon, serverSubtotal)
          if (r.valid) serverCouponDiscount = r.discount
        }
      } catch { serverCouponDiscount = 0 }
    }

    // ── HU-164 · pipeline único del total (lib/checkout-pricing): subtotal(BD)
    // − promociones − VIP − cupón (con tope, nunca negativo ni sobre el envío)
    // + envío = base gravable; luego impuestos y, al final, el valor guardado.
    // El cliente no decide el total; `discount`/`total`/`subtotal` recibidos se ignoran.
    const pre = preTaxTotals({
      subtotal: serverSubtotal, shipping: serverShipping, decimals: currencyDecimals(orderCurrency),
      discounts: { promotions: promoApplied, vip: vipDiscount, coupon: serverCouponDiscount > 0 && coupon_code ? { code: String(coupon_code), amount: serverCouponDiscount } : null },
    })
    // HU-499 · trazabilidad del descuento: cupón aplicado y desglose (promociones, cupón, VIP).
    const discountOrderFields = pre.discountDetail
      ? { ...(pre.couponCode ? { coupon_code: pre.couponCode } : {}), discount_detail: pre.discountDetail }
      : {}
    const effectiveDiscount = pre.discount
    let effectiveTotal = pre.taxable
    // ── HU-467 AC-4 · impuesto del país: incluido (se discrimina) o agregado al total.
    // HU-149 · con reglas por clase de producto y destino manda el motor de impuestos;
    // sin reglas, la tarifa única del mercado (HU-467). Fail-safe: si el motor falla, mercado.
    let tax: { tax: number; total: number } = pricing.market ? computeTax(effectiveTotal, { ...pricing.market, currency: orderCurrency }) : { tax: 0, total: effectiveTotal }
    let taxBreakdown: TaxBreakdownEntry[] | null = null
    try {
      const mdbTax = getMachineDb(tenantId)
      const setup = await getTaxSetup(mdbTax, tenantId)
      if (setup.active) {
        const classes = await getVariantTaxClasses(mdbTax, orderItems.map((i) => i.variant_id).filter((v): v is number => !!v))
        const r = computeOrderTaxes({
          lines: orderItems.map((i) => ({ amount: i.price * i.qty, taxClassId: classes.get(i.variant_id) ?? null })),
          shipping: serverShipping,
          discount: pre.discount,
          destination: { country: (address?.country as string | undefined) ?? ((pricing.market as { countries?: string[] } | null)?.countries?.[0]) ?? 'CO', region: isPickup ? null : (address?.department as string | undefined) ?? null },
          rules: setup.rules, defaultClassId: setup.defaultClassId,
          pricesIncludeTax: pricing.market?.tax_included ?? true,
          decimals: currencyDecimals(orderCurrency),
        })
        tax = { tax: r.tax, total: r.total }
        taxBreakdown = r.breakdown
        orderItems = orderItems.map((i, idx) => ({ ...i, tax_rate: r.lineRates[idx] }))
      }
    } catch (e) {
      safeLog('warn', 'checkout.tax', 'motor de impuestos no disponible; se usa la tarifa del mercado', { error: e instanceof Error ? e.message : String(e) })
    }
    effectiveTotal = tax.total
    // Solo se escriben si difieren del valor por defecto de la columna (COP, sin
    // impuesto): así una tienda sin multimoneda no depende de la migración e17/82.
    const currencyOrderFields = (orderCurrency !== 'COP' || tax.tax > 0 || pricing.converting)
      ? {
          currency: orderCurrency,
          tax_amount: tax.tax,
          ...(taxBreakdown ? { tax_breakdown: taxBreakdown } : {}),
          fx_rate: pricing.converting ? (pricing.market?.fx_rate ?? null) : null,
          market_key: pricing.market?.key ?? null,
        }
      : {}

    // ── HU-148 Fase 2 · canje de gift card / saldo a favor (guarded). Valida y
    // aplica server-side sobre el monto ya descontado. Decremento ATÓMICO de la
    // gift card + asiento en el ledger de saldo. Reduce el monto a cobrar a la
    // pasarela. Solo actúa si el cliente envió un código o pidió usar su saldo.
    let giftCardCodeApplied: string | null = null
    let giftCardAmount = 0
    let storeCreditAmount = 0
    let creditCustomerId: string | null = null
    let appliedGiftCardId: number | null = null
    if (gift_card_code || use_store_credit) {
      try {
        const mdb = getMachineDb(tenantId)
        // Saldo disponible de gift card (si se envió un código válido).
        let giftCardId: number | null = null
        let giftCardBalance = 0
        if (gift_card_code) {
          const gc = await getGiftCardByCode(String(gift_card_code), mdb)
          // HU-467 AC-6 · la gift card solo se canjea en su moneda.
          if (gc && gc.active && gc.balance > 0 && storedValueUsable((gc as { currency?: string | null }).currency, pricing) && (!gc.expires_at || Date.now() < new Date(gc.expires_at).getTime())) {
            giftCardId = gc.id; giftCardBalance = gc.balance; giftCardCodeApplied = gc.code
          }
        }
        // Saldo a favor del cliente autenticado.
        let storeCredit = 0
        // HU-467 AC-6 · el saldo a favor está en la moneda base.
        if (use_store_credit && !pricing.converting) {
          const su = await stackServerApp.getUser().catch(() => null)
          if (su?.id) {
            const custId = await findCustomerIdByStackId(su.id, mdb)
            if (custId) { creditCustomerId = custId; storeCredit = await getStoreCreditBalance(creditCustomerId, mdb) }
          }
        }
        const plan = computeRedemption(effectiveTotal, giftCardBalance, storeCredit)
        // HU-298 · canje ATÓMICO: gift card + saldo en una sola transacción (RPC
        // con FOR UPDATE), revalidando saldo/vigencia server-side. Devuelve lo
        // efectivamente aplicado (mínimo entre lo pedido y lo disponible).
        const applied = await redeemStoreValue(mdb, {
          tenantId,
          giftCardId,
          giftCardAmount: plan.giftCardApplied,
          customerId: creditCustomerId,
          storeCreditAmount: use_store_credit && creditCustomerId ? plan.creditApplied : 0,
          orderId: null,
          idempotencyKey: redeemKey,
        })
        giftCardAmount = applied.giftCardApplied
        storeCreditAmount = applied.storeCreditApplied
        appliedGiftCardId = giftCardAmount > 0 ? giftCardId : null
        if (!giftCardAmount) giftCardCodeApplied = null
        // HU-164 · paso 5 del pipeline: valor guardado con tope sobre el total.
        const fin = finalizeTotals(pre, { tax: 0, total: effectiveTotal }, { giftCard: giftCardAmount, storeCredit: storeCreditAmount }, currencyDecimals(orderCurrency))
        effectiveTotal = fin.due
      } catch (e) {
        // Fail-safe: ante error de canje no se cobra el crédito ni se bloquea;
        // se sigue con el monto sin crédito.
        console.error('[checkout] canje gift card/saldo:', e instanceof Error ? e.message : e)
        giftCardCodeApplied = null; giftCardAmount = 0; storeCreditAmount = 0
      }
    }
    const creditPaid = giftCardAmount + storeCreditAmount
    if (creditPaid > 0) {
      redeemState = { tenantId, giftCardId: appliedGiftCardId, giftCardAmount, customerId: creditCustomerId, storeCreditAmount, idempotencyKey: redeemKey }
    }
    // HU-164 AC-4 · desglose del pipeline para la UI y la confirmación.
    const breakdown = pricingBreakdown(finalizeTotals(pre, tax, { giftCard: giftCardAmount, storeCredit: storeCreditAmount }, currencyDecimals(orderCurrency)))
    const creditOrderFields = {
      gift_card_code: giftCardCodeApplied,
      gift_card_amount: giftCardAmount,
      store_credit_amount: storeCreditAmount,
    }

    // ── SEGURIDAD: la pasarela se deriva SIEMPRE del servidor (instancia activa),
    // nunca del `payment_method` que envía el cliente. ADR-004: resuelve la
    // instancia activa (integration_instances) con fallback al legacy payment_config.
    let active
    try {
      // HU-441: "Merkiai Pagos" trae sus credenciales de la consola (fail-closed).
      active = await hydrateManagedPayment(await resolveActivePayment(getMachineDb(tenantId), tenantId), tenantId)
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Pasarela de pago no disponible'
      console.error(`[checkout] 503: ${reason}`)
      return NextResponse.json({ error: reason }, { status: 503 })
    }
    const activeProvider = active?.provider ?? 'none'
    // HU-467 AC-3 · la pasarela debe aceptar la moneda del pedido.
    if (effectiveTotal > 0 && active && !providerSupportsCurrency(activeProvider, orderCurrency)) {
      return NextResponse.json({ error: `El medio de pago de la tienda no acepta ${orderCurrency}.` }, { status: 422 })
    }

    // E17/HU-157: la base URL (webhook + return de pagos) sale del host del
    // tenant (subdominio/dominio propio), no de una env global. Fallback a
    // NEXT_PUBLIC_SITE_URL en single-tenant/dev.
    const siteUrl = (await canonicalSiteUrl(req))

    // ── HU-156: provisioning del cliente + enlace del pedido. Si hay sesión,
    // asegura la fila en `customers` (vincula por stack_id / email, reclama
    // pedidos de invitado previos) y enlaza el pedido con `customer_id`. Para
    // invitados queda `null` y se reclama cuando el email se registre. Nunca
    // bloquea el checkout.
    let customerId: string | undefined
    try {
      const sessionUser = await stackServerApp.getUser()
      if (sessionUser?.id && sessionUser?.primaryEmail) {
        const customer = await ensureCustomer({
          stackUserId: sessionUser.id,
          email: sessionUser.primaryEmail,
          name,
          tenantId,
        }, getMachineDb(tenantId))
        customerId = customer.id
      }
    } catch {
      /* provisioning best-effort: no bloquear el checkout */
    }

    // Guarda la dirección del usuario logueado (silencioso, no bloquea el checkout)
    // y, HU-109, marca recuperado su carrito abandonado (no se le recordará).
    const autoSaveAddress = async (orderNumber?: string) => {
      if (orderNumber) await markCartRecovered(getMachineDb(tenantId), tenantId, email, orderNumber).catch(() => { /* mejor esfuerzo */ })
      // HU-153 · consentimiento para avisos por WhatsApp/SMS (best-effort; sin migración 136 no hace nada).
      if (orderNumber && messaging_opt_in === true) {
        const mdb = getMachineDb(tenantId)
        await setOrderMessagingOptIn(mdb, orderNumber)
        // HU-527 · queda en el historial de consentimiento del cliente (best-effort; sin la 137 se omite).
        const channel = await getActiveMessagingChannel(mdb, tenantId)
        if (channel) await recordConsent(mdb, tenantId, { email, channel, granted: true, source: 'checkout' })
      }
      // E22 · HU-331 · campaña de origen (primer toque) del pedido; best-effort.
      if (orderNumber) {
        const utm = resolveAttribution(null, parseUtmCookie(req.cookies.get(UTM_COOKIE)?.value))
        await setOrderAttribution(getMachineDb(tenantId), orderNumber, utm).catch(() => { /* sin migración 93 */ })
      }
      if (isPickup) return // la dirección del pedido es la del punto de retiro
      try {
        const sessionUser = await stackServerApp.getUser()
        if (sessionUser?.id && sessionUser?.primaryEmail) {
          saveAddressForUser(sessionUser.id, sessionUser.primaryEmail, {
            name,
            phone: phone ?? null,
            address: shippingAddr.address,
            city: shippingAddr.city,
            department: shippingAddr.department || null,
            postal_code: shippingAddr.postal_code ?? null,
            country: shippingAddr.country,
            neighborhood: shippingAddr.neighborhood ?? null,
            phone_e164: shippingAddr.phone_e164 ?? null,
          }, tenantId)
        }
      } catch { /* non-critical */ }
    }

    // ── HU-148 · Pago TOTAL con crédito: si gift card + saldo cubren todo, no
    // hay pasarela. Se crea la orden pagada (manual/approved), se aplica stock
    // (idempotente) y se enlaza el consumo de saldo al pedido.
    if (creditPaid > 0 && effectiveTotal <= 0) {
      const mdb = getMachineDb(tenantId)
      const order = await createOrder({
        tenant_id: tenantId,
        customer_id: customerId,
        customer_name: name,
        customer_email: email,
        customer_phone: phone ?? null,
        shipping_addr: shippingAddr, locale: orderLocale, ...fulfillmentFields,
        items: orderItems,
        subtotal: serverSubtotal,
        shipping_cost: serverShipping,
        discount: effectiveDiscount,
        total: 0,
        payment_method: 'manual',
        payment_status: 'approved',
        skydropx_rate_id,
        carrier_name,
        ...creditOrderFields, ...currencyOrderFields, ...billingOrderFields, ...discountOrderFields,
      }, mdb)
      await applyStockForOrder(order.order_number).catch((e) => console.error('[checkout] applyStock credit:', e instanceof Error ? e.message : e))
      orderWasCreated = true
      await autoSaveAddress(order.order_number)
      return NextResponse.json({ order_number: order.order_number, order_id: order.id, payment_url: null, manual: true, paid_with_credit: true, breakdown })
    }

    // ── Caso 'none': no hay pasarela de pago activa → el pedido se crea como
    // 'manual' y queda payment_status 'pending', sujeto a validación del
    // administrador. No se genera ningún pago en línea.
    if (activeProvider === 'none') {
      const order = await createOrder({
        tenant_id: tenantId,
        customer_id: customerId,
        customer_name: name,
        customer_email: email,
        customer_phone: phone ?? null,
        shipping_addr: shippingAddr, locale: orderLocale, ...fulfillmentFields,
        items: orderItems,
        subtotal: serverSubtotal,
        shipping_cost: serverShipping,
        discount: effectiveDiscount,
        total: effectiveTotal,
        payment_method: 'manual',
        skydropx_rate_id,
        carrier_name,
        ...creditOrderFields, ...currencyOrderFields, ...billingOrderFields, ...discountOrderFields,
      }, getMachineDb(tenantId))
      orderWasCreated = true
      await autoSaveAddress(order.order_number)
      return NextResponse.json({
        breakdown,
        order_number: order.order_number,
        order_id: order.id,
        payment_url: null,
        manual: true,
      })
    }

    // ── Tu Compra (modalidad integrador): transaccional por medio de pago.
    // El cliente eligió el medio (PSE/Nequi/…) y sus datos; el servidor arma la
    // transacción con Referencia=order_number → urlBanco. Los IDs de método son
    // configurables (payment_config.tucompra_methods; difieren demo/prod).
    if (activeProvider === 'tucompra') {
      const tc = (tucompra ?? {}) as {
        method?: string; bankCode?: string; bankName?: string; personType?: string; document?: string; docType?: string; phone?: string
      }
      const methods = (Array.isArray(active?.settings?.methods) ? active!.settings.methods : []) as Array<{ tipo: string; id: string; enabled?: boolean }>
      const cfgMethod = methods.find((m) => m.tipo === tc.method && m.enabled !== false)
      if (!tc.method || !cfgMethod?.id) {
        return NextResponse.json({ error: 'Selecciona un medio de pago de Tu Compra.' }, { status: 400 })
      }
      if (tc.method === 'pse' && !tc.bankCode) {
        return NextResponse.json({ error: 'Selecciona tu banco para PSE.' }, { status: 400 })
      }
      // Tu Compra exige el documento del comprador en TODOS los medios (PSE incluido).
      if (!tc.document || !tc.document.trim()) {
        return NextResponse.json({ error: 'Ingresa tu número de documento (cédula) para pagar con Tu Compra.' }, { status: 400 })
      }

      const order = await createOrder({
        tenant_id: tenantId,
        customer_id: customerId,
        customer_name: name, customer_email: email, customer_phone: phone ?? null,
        shipping_addr: shippingAddr, locale: orderLocale, ...fulfillmentFields, items: orderItems, subtotal: serverSubtotal, shipping_cost: serverShipping, discount: effectiveDiscount, total: effectiveTotal,
        payment_method: 'tucompra', skydropx_rate_id, carrier_name, ...creditOrderFields, ...currencyOrderFields, ...billingOrderFields, ...discountOrderFields,
      }, getMachineDb(tenantId))
      orderWasCreated = true
      await autoSaveAddress(order.order_number)

      const tcCreds = active!.credentials
      const gw = new TuCompraGateway({
        usuario:   tcCreds.user!,
        clave:     tcCreds.password!,
        terminal:  tcCreds.terminal!,
        apiUrl:    (active!.settings.api_url as string | undefined) ?? undefined,
        publicKey: tcCreds.public_key ?? undefined,
      })
      const returnUrl = `${siteUrl}/checkout/confirmation?order=${order.order_number}`
      const metodo = tc.method === 'pse'
        ? TuCompraGateway.metodoPSE(cfgMethod.id, tc.bankCode!, tc.bankName ?? '', tc.personType === '1' ? '1' : '0', returnUrl)
        : TuCompraGateway.metodoSimple(cfgMethod.id)

      try {
        const result = await gw.createIntegradorTransaction({
          referencia: order.order_number,
          valorTotal: effectiveTotal,
          descripcion: `Pedido ${order.order_number}`,
          correo: email,
          nombre: name,
          celular: tc.phone ?? phone ?? undefined,
          telefono: phone ?? undefined,
          documento: tc.document ?? undefined,
          tipoDocumento: tc.docType ?? undefined,
          ciudad: address.city,
          pais: 'CO',
        }, metodo)

        // HU-185: sin volcar la respuesta completa de la pasarela (puede traer datos del pagador).
        safeLog('info', 'checkout.tucompra', 'resultado de la pasarela', { codigoRespuesta: result.codigoRespuesta, estado: result.estado, metodo: tc.method, metodoId: cfgMethod.id })

        // Persistir el CodigoSeguimiento (obligatorio para consultar estado y para
        // finalizar Daviplata) y el número de transacción en la orden.
        if (result.codigoSeguimiento || result.numeroTransaccion) {
          await patchOrderById(order.id, {
            tucompra_codigo_seguimiento: result.codigoSeguimiento ?? null,
            tucompra_numero_transaccion: result.numeroTransaccion ?? null,
            updated_at: new Date().toISOString(),
          }, getMachineDb(tenantId))
        }

        // Se distingue el RECHAZO del cliente (código 1) del ERROR/CONFIGURACIÓN
        // (código 99). En ambos casos se marca el pedido rechazado (no huérfano).
        if (result.codigoRespuesta === '1' || result.codigoRespuesta === '99') {
          await patchOrderById(order.id, { payment_status: 'rejected', updated_at: new Date().toISOString() }, getMachineDb(tenantId))

          if (result.codigoRespuesta === '1') {
            // Rechazo de la entidad (resultado de negocio, NO error de servidor).
            console.warn('[checkout/tucompra] rechazada →', result.descripcion, 'estado:', result.estado)
            const motivo = (result.descripcion ?? '').replace(/^\s*\d+\s*-\s*/, '').trim()
            return NextResponse.json({
              rejected: true,
              error: motivo ? `Pago rechazado: ${motivo}` : 'El pago fue rechazado. Intenta con otro banco o medio de pago.',
            }, { status: 402 })
          }

          // Código 99 = error inesperado / medio no configurado o inactivo. Es un
          // problema de configuración del comercio, no del comprador: se registra el
          // detalle técnico para el admin y se muestra un mensaje genérico al cliente.
          console.error('[checkout/tucompra] error/config (código 99) →', result.descripcion, 'método:', tc.method)
          return NextResponse.json({
            error: 'Este medio de pago no está disponible en este momento. Por favor intenta con otro medio.',
          }, { status: 502 })
        }

        // Flujo según el medio de pago (cada uno es distinto en la modalidad integrador).
        const base = { order_number: order.order_number, order_id: order.id, codigoSeguimiento: result.codigoSeguimiento ?? null, breakdown }
        if (tc.method === 'pse') {
          // Producción: redirección a la página del banco.
          if (result.urlBanco) {
            return NextResponse.json({ ...base, tucompra: { method: 'pse', flow: 'redirect' }, payment_url: result.urlBanco })
          }
          // Demo (bancos de prueba APROBADAS/RECHAZADAS/PENDIENTES) o resolución
          // inmediata: no hay urlBanco. Si la transacción se aceptó (código 0), se
          // envía a confirmación y el reconcile determina el estado real por API.
          if (result.codigoRespuesta === '0' || result.codigoRespuesta === '2') {
            return NextResponse.json({ ...base, tucompra: { method: 'pse', flow: 'confirm' } })
          }
          return NextResponse.json({ error: `Tu Compra no devolvió la URL del banco (código ${result.codigoRespuesta}).` }, { status: 502 })
        }
        if (tc.method === 'referenciado') {
          // Comprobante/PDF con código de barras; el pedido queda pendiente hasta el pago.
          return NextResponse.json({ ...base, tucompra: { method: 'referenciado', flow: 'voucher', voucher_url: result.urlBanco ?? null } })
        }
        if (tc.method === 'nequi') {
          // Push a la app Nequi: el cliente aprueba en su teléfono; luego se consulta estado.
          return NextResponse.json({ ...base, tucompra: { method: 'nequi', flow: 'push' } })
        }
        if (tc.method === 'daviplata') {
          // Requiere OTP: el cliente ingresa el código y se llama finalizaPagoDaviplata.
          return NextResponse.json({ ...base, tucompra: { method: 'daviplata', flow: 'otp' } })
        }
        // Fallback defensivo.
        return NextResponse.json({ ...base, tucompra: { method: tc.method, flow: 'unknown' }, payment_url: result.urlBanco ?? null })
      } catch (err) {
        console.error('[checkout/tucompra] transacción falló:', err)
        return NextResponse.json({ error: 'No se pudo iniciar el pago con Tu Compra.' }, { status: 502 })
      }
    }

    // ── Pasarela activa: construir el gateway desde la instancia activa
    let gateway
    try {
      gateway = gatewayFromInstance(active!.provider, active!.credentials, active!.settings)
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Pasarela de pago no disponible'
      console.error(`[checkout] 503: gatewayFromInstance("${activeProvider}") — ${reason}`)
      return NextResponse.json({ error: reason }, { status: 503 })
    }

    // Crear la orden en la BD (payment_status: 'pending')
    const order = await createOrder({
      tenant_id: tenantId,
      customer_id: customerId,
      customer_name: name,
      customer_email: email,
      customer_phone: phone ?? null,
      shipping_addr: shippingAddr, locale: orderLocale, ...fulfillmentFields,
      items: orderItems,
      subtotal: serverSubtotal,
      shipping_cost: serverShipping,
      discount: effectiveDiscount,
      total: effectiveTotal,
      payment_method: gatewayMethod(activeProvider) as 'wompi' | 'mercadopago' | 'tucompra' | 'bold' | 'payzen' | 'stripe' | 'paypal',
      skydropx_rate_id,
      carrier_name,
      ...creditOrderFields, ...currencyOrderFields, ...billingOrderFields, ...discountOrderFields,
    }, getMachineDb(tenantId))
    orderWasCreated = true

    await autoSaveAddress(order.order_number)

    const confirmUrl = `${siteUrl}/checkout/confirmation?order=${order.order_number}`

    const payment_url = await gateway.createPaymentUrl({
      orderNumber: order.order_number,
      amountInCents: Math.round(effectiveTotal * 100),
      currency: orderCurrency,
      customerEmail: email,
      customerName: name,
      customerPhone: phone ?? undefined,
      // HU-465 · la pasarela muestra su página en el idioma del pedido (si lo soporta).
      locale: orderLocale,
      items: (orderItems as Array<{ variant_id: number; product_name?: string; qty: number; price?: number }>).map((i) => ({
        id: String(i.variant_id),
        title: i.product_name ?? '',
        quantity: i.qty,
        unit_price: i.price ?? 0,
      })),
      redirectUrl: confirmUrl,
      webhookUrl: `${siteUrl}/api/webhooks/${gatewayMethod(activeProvider)}`,
    })

    return NextResponse.json({
      breakdown,
      order_number: order.order_number,
      order_id: order.id,
      payment_url,
    })
  } catch (err) {
    console.error('[checkout] Error:', err)
    // HU-170 · reporte de error de aplicación (best-effort, con contexto de tenant).
    reportError(err, { scope: 'checkout', tenantId: redeemState?.tenantId })
    // HU-298 · si el crédito se consumió pero no se llegó a crear el pedido,
    // se revierte (reverso) para no dejar "crédito consumido sin pedido".
    if (redeemState && !orderWasCreated) {
      const mdbc = getMachineDb(redeemState.tenantId)
      await refundStoreValue(mdbc, redeemState)
        .catch((e) => console.error('[checkout] reverso de crédito:', e instanceof Error ? e.message : e))
      // HU-298 · invalida el reclamo de idempotencia: tras el reverso, un reintento
      // del mismo intento DEBE volver a descontar (si no, aplicaría el crédito sin cobro).
      if (redeemState.idempotencyKey) {
        try {
          await clearRedemptionIdempotency(redeemState.tenantId, redeemState.idempotencyKey, mdbc)
        } catch (e) {
          console.error('[checkout] limpieza idempotencia:', e instanceof Error ? e.message : e)
        }
      }
    }
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
