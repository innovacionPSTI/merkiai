'use client'

import { useState, useEffect, useRef } from 'react'
import Link from 'next/link'
import { useCartStore } from '@/store/cart'
import type { ShippingRate } from '@/lib/shipping/types'
import SearchableSelect from '@/components/ui/SearchableSelect'
import { DEPARTMENTS, getCitiesForDepartment } from '@merkiai/ui'
import { getRegion, validateAddress, countryName } from '@merkiai/i18n'
import RegionalAddressFields from '@/components/address/RegionalAddressFields'
import { useT, useFormat, useLocale } from '@/components/i18n/I18nProvider'
import { track, rememberPurchase } from '@/lib/track'

type Step = 1 | 2 | 3

interface ContactInfo { email: string }

interface ShippingInfo {
  name: string; lastname: string; address: string
  city: string; department: string; phone: string; postal_code: string
  /** HU-468 · país de envío (ISO alfa-2) y barrio/colonia (México). */
  country: string; neighborhood: string
}

interface ShippingPublicConfig {
  provider: 'fixed' | 'skydropx'
  fixed_rate: number
  free_shipping_enabled: boolean
  free_shipping_min_amount: number
  /** HU-467 · impuesto del mercado (incluido en el precio o agregado al total). */
  tax?: { rate: number; included: boolean }
}

interface SavedAddress {
  full_name: string
  phone: string | null
  address: string
  city: string
  department: string | null
  postal_code: string | null
  is_default: boolean
  country?: string | null
  neighborhood?: string | null
}

interface Props {
  initialEmail?: string
  defaultAddress?: SavedAddress | null
  /** HU-468 · países a los que vende la tienda (el primero es el predeterminado). */
  countries?: string[]
  /** HU-153 · canal de avisos activo de la tienda (null = no ofrece la casilla). */
  messagingChannel?: 'whatsapp' | 'sms' | null
}


const FALLBACK_CFG: ShippingPublicConfig = {
  provider: 'fixed', fixed_rate: 8000,
  free_shipping_enabled: true, free_shipping_min_amount: 100000,
}

interface GatewayOption { value: string; label: string; desc: string }

const FALLBACK_GATEWAYS: GatewayOption[] = [
  { value: 'wompi', label: 'Wompi', desc: 'Tarjeta débito/crédito, PSE, Bancolombia' },
]

function addressToShipping(addr: SavedAddress, countries: string[]): ShippingInfo {
  const parts = addr.full_name.trim().split(/\s+/)
  return {
    name: parts[0] ?? '',
    lastname: parts.slice(1).join(' '),
    phone: addr.phone ?? '',
    address: addr.address,
    city: addr.city,
    department: addr.department ?? '',
    postal_code: addr.postal_code ?? '',
    country: addr.country && countries.includes(addr.country) ? addr.country : (countries[0] ?? 'CO'),
    neighborhood: addr.neighborhood ?? '',
  }
}

export default function CheckoutClient({ initialEmail = '', defaultAddress = null, countries = ['CO'], messagingChannel = null }: Props) {
  // HU-153 · consentimiento explícito para avisos por WhatsApp/SMS (desmarcado por defecto).
  const [messagingOptIn, setMessagingOptIn] = useState(false)
  const { items, subtotal, clearCart, currency: cartCurrency } = useCartStore()
  // E28 · HU-465 · textos y formatos en el idioma de la petición.
  const t = useT('web.checkout')
  const tr = useT()
  const { money } = useFormat()
  const locale = useLocale()
  const fmt = (n: number) => money(n)

  // HU-298 · clave de idempotencia estable por intento de checkout: se reutiliza
  // en cada reintento (reenvío) del mismo pago para que el canje de gift card/saldo
  // no se descuente dos veces. Se renueva solo al montar un nuevo checkout.
  const idempotencyKeyRef = useRef<string>(
    (typeof crypto !== 'undefined' && 'randomUUID' in crypto)
      ? crypto.randomUUID()
      : `ck-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  )
  const [step, setStep]         = useState<Step>(1)
  const [contact, setContact]   = useState<ContactInfo>({ email: initialEmail })
  const [shipping, setShipping] = useState<ShippingInfo>(
    defaultAddress
      ? addressToShipping(defaultAddress, countries)
      : { name: '', lastname: '', address: '', city: '', department: '', phone: '', postal_code: '', country: countries[0] ?? 'CO', neighborhood: '' }
  )
  const [paymentMethod, setPaymentMethod] = useState<string>('wompi')
  const [gateways, setGateways]           = useState<GatewayOption[]>(FALLBACK_GATEWAYS)
  const [manualPayment, setManualPayment] = useState(false)
  const [loading, setLoading]   = useState(false)

  // HU-110/181 · retiro en tienda: puntos de retiro con disponibilidad del carrito.
  const [pickupPoints, setPickupPoints] = useState<Array<{ id: number; name: string; address: string | null; city: string | null; instructions: string | null; hours: string | null; available: boolean }>>([])
  const [fulfillment, setFulfillment] = useState<'shipping' | 'pickup'>('shipping')
  const [pickupId, setPickupId] = useState<number | null>(null)
  const isPickup = fulfillment === 'pickup'
  useEffect(() => {
    if (items.length === 0) return
    let alive = true
    fetch('/api/checkout/pickup-points', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: items.filter((i) => !i.bundleId).map((i) => ({ variant_id: i.variantId, qty: i.qty })) }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (!alive) return
        const pts = d?.enabled && Array.isArray(d.points) ? d.points : []
        setPickupPoints(pts)
        if (!pts.length) { setFulfillment('shipping'); setPickupId(null) }
        else setPickupId((cur) => (cur && pts.some((p: { id: number; available: boolean }) => p.id === cur && p.available) ? cur : null))
      })
      .catch(() => { /* sin retiro */ })
    return () => { alive = false }
  }, [items])

  // HU-109 · si viene del enlace de recuperación, prellenar el correo guardado en la sesión.
  useEffect(() => {
    if (contact.email) return
    try {
      const saved = sessionStorage.getItem('merkiai.checkout.email')
      if (saved) { setContact({ email: saved }); sessionStorage.removeItem('merkiai.checkout.email') }
    } catch { /* sin storage */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // HU-109 · foto del carrito para el recordatorio de carrito abandonado: con el
  // correo ya escrito, se envía (con espera) al cambiar correo, nombre o carrito.
  // Mejor esfuerzo: nunca bloquea ni muestra errores.
  useEffect(() => {
    const email = contact.email.trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || items.length === 0) return
    const timer = setTimeout(() => {
      fetch('/api/cart/snapshot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        keepalive: true,
        body: JSON.stringify({
          email,
          name: [shipping.name, shipping.lastname].filter(Boolean).join(' ') || undefined,
          currency: cartCurrency,
          items: items.map((i) => ({
            variantId: i.variantId, productId: i.productId, bundleId: i.bundleId, productSlug: i.productSlug,
            productName: i.productName, variantLabel: i.variantLabel, price: i.price, qty: i.qty, imageUrl: i.imageUrl,
          })),
        }),
      }).catch(() => { /* mejor esfuerzo */ })
    }, 1500)
    return () => clearTimeout(timer)
  }, [contact.email, shipping.name, shipping.lastname, items, cartCurrency])

  // Tu Compra (modalidad integrador): medios habilitados + selección del cliente
  const [tcMethods, setTcMethods] = useState<string[]>([])
  const [tcBanks, setTcBanks]     = useState<Array<{ codigo: string; nombre: string }>>([])
  const [tc, setTc] = useState<{ method: string; bankCode: string; personType: string; phone: string; document: string; docType: string }>(
    { method: '', bankCode: '', personType: '0', phone: '', document: '', docType: '1' }
  )
  // Flujo post-creación de Tu Compra que se resuelve en la propia página:
  // Nequi (push/aprobación en app + polling) y Daviplata (OTP).
  const [tcFlow, setTcFlow] = useState<{ flow: string; order: string } | null>(null)
  const [tcOtp, setTcOtp]   = useState('')
  const [tcBusy, setTcBusy] = useState(false)
  const [tcError, setTcError] = useState('')
  // Error de envío del pedido, mostrado inline (no bloqueante) en el paso de pago.
  const [submitError, setSubmitError] = useState('')
  const [taxPreview, setTaxPreview] = useState<{ tax: number; total: number } | null>(null)
  // HU-166 · factura con datos del comprador (si no, se emite a consumidor final).
  const [billing, setBilling] = useState({ wants_invoice: false, doc_type: 'CC', doc_number: '', name: '', email: '' })

  // Envío
  const [shippingCfg, setShippingCfg]       = useState<ShippingPublicConfig>(FALLBACK_CFG)
  const [availableRates, setAvailableRates] = useState<ShippingRate[]>([])
  const [selectedRateId, setSelectedRateId] = useState<string | null>(null)
  const [ratesLoading, setRatesLoading]     = useState(false)
  const [ratesFetched, setRatesFetched]     = useState(false)
  const [ratesError, setRatesError]         = useState('')

  // Cupón
  const [couponCode, setCouponCode]         = useState('')
  const [couponDiscount, setCouponDiscount] = useState(0)
  const [couponApplied, setCouponApplied]   = useState<string | null>(null)
  const [couponLoading, setCouponLoading]   = useState(false)
  const [couponError, setCouponError]       = useState('')

  // HU-148 · gift card + saldo a favor
  const [giftCardCode, setGiftCardCode]     = useState('')
  const [giftCardBalance, setGiftCardBalance] = useState(0)   // saldo disponible de la gift card validada
  const [giftCardError, setGiftCardError]   = useState('')
  const [storeCredit, setStoreCredit]       = useState(0)     // saldo a favor del cliente
  const [useCredit, setUseCredit]           = useState(false)

  // Cargar config de envío y pasarelas activas al montar
  useEffect(() => {
    fetch('/api/shipping/config')
      .then((r) => r.ok ? r.json() : null)
      .then((d) => { if (d) setShippingCfg(d) })
      .catch(() => {})

    fetch('/api/checkout/gateways')
      .then((r) => r.ok ? r.json() : null)
      .then((d: { gateways: GatewayOption[]; manual?: boolean; tucompraMethods?: string[] } | null) => {
        if (!d) return
        if (d.manual || !d.gateways?.length) {
          // Sin pasarela activa → pago validado por el administrador
          setManualPayment(true)
          setGateways([])
        } else {
          setManualPayment(false)
          setGateways(d.gateways)
          setPaymentMethod(d.gateways[0].value)
          const tcm = d.tucompraMethods ?? []
          setTcMethods(tcm)
          if (tcm.length) setTc((p) => ({ ...p, method: tcm[0] }))
        }
      })
      .catch(() => {})
  }, [])

  // Carga los bancos PSE cuando se elige ese medio de Tu Compra
  useEffect(() => {
    if (paymentMethod === 'tucompra' && tc.method === 'pse' && tcBanks.length === 0) {
      fetch('/api/checkout/tucompra/banks')
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { banks?: Array<{ codigo: string; nombre: string }> } | null) => { if (d?.banks) setTcBanks(d.banks) })
        .catch(() => {})
    }
  }, [paymentMethod, tc.method, tcBanks.length])

  // Nequi (push): consulta el estado cada 5s hasta aprobar/rechazar.
  useEffect(() => {
    if (tcFlow?.flow !== 'push') return
    let stopped = false
    // Tu Compra: la push de Nequi está vigente 15 min. Cortamos el polling al
    // vencer para no quedar consultando indefinidamente.
    const deadline = Date.now() + 15 * 60 * 1000
    const poll = async () => {
      if (stopped) return
      if (Date.now() > deadline) { stopped = true; setTcError('El cobro de Nequi expiró (15 minutos). Intenta de nuevo o con otro medio.'); return }
      try {
        const r = await fetch('/api/checkout/tucompra/reconcile', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ order: tcFlow.order }),
        })
        const d = await r.json()
        if (d.status === 'approved') { stopped = true; window.location.href = `/checkout/confirmation?order=${tcFlow.order}`; return }
        if (d.status === 'rejected') { stopped = true; setTcError('El pago fue rechazado o expiró. Intenta con otro medio.'); return }
      } catch { /* reintenta */ }
      if (!stopped) setTimeout(poll, 5000)
    }
    const t = setTimeout(poll, 5000)
    return () => { stopped = true; clearTimeout(t) }
  }, [tcFlow])

  // Daviplata (OTP): confirma con el código que recibió el cliente.
  async function submitDaviplataOtp() {
    if (!tcFlow) return
    setTcBusy(true); setTcError('')
    try {
      const r = await fetch('/api/checkout/tucompra/finalize-daviplata', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order: tcFlow.order, otp: tcOtp }),
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'No se pudo confirmar el pago')
      if (d.status === 'approved') { window.location.href = `/checkout/confirmation?order=${tcFlow.order}`; return }
      setTcError('El pago sigue pendiente. Verifica el código e intenta de nuevo.')
    } catch (e) {
      setTcError(e instanceof Error ? e.message : 'Error')
    } finally {
      setTcBusy(false)
    }
  }

  // Obtener tarifas Skydropx
  const fetchRates = async () => {
    // HU-468 · la transportadora integrada cotiza solo envíos dentro de Colombia.
    if (shippingCfg.provider !== 'skydropx' || shipping.country !== 'CO') return
    setRatesLoading(true)
    setAvailableRates([])
    setSelectedRateId(null)
    setRatesFetched(false)
    setRatesError('')
    try {
      const res = await fetch('/api/shipping/rates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          address: {
            name: `${shipping.name} ${shipping.lastname}`.trim(),
            street: shipping.address,
            city: shipping.city,
            department: shipping.department,
            postal_code: shipping.postal_code,
            phone: shipping.phone,
            email: contact.email,
          },
          items: items.map((i) => ({
            variant_id: i.bundleId ? undefined : i.variantId,
            weight:    i.weight,
            weight_kg: i.weight_kg ?? null,
            length_cm: i.length_cm ?? null,
            width_cm:  i.width_cm  ?? null,
            height_cm: i.height_cm ?? null,
            price:     i.price,
            qty:       i.qty,
          })),
        }),
      })
      if (res.ok) {
        const data = await res.json()
        const rates: ShippingRate[] = data.rates ?? []
        setAvailableRates(rates)
        if (rates.length > 0) setSelectedRateId(rates[0].id)
      } else {
        // Error de cotización (p.ej. total muy bajo, dirección inválida): mensaje inline.
        const data = await res.json().catch(() => ({}))
        setRatesError(data.error || t('rates_error'))
      }
    } catch {
      setRatesError(t('rates_error'))
    }
    finally {
      setRatesLoading(false)
      setRatesFetched(true)
    }
  }

  // Aplicar cupón
  const applyCoupon = async () => {
    if (!couponCode.trim()) return
    setCouponLoading(true)
    setCouponError('')
    try {
      const res = await fetch('/api/checkout/coupon', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: couponCode.trim(), subtotal: sub }),
      })
      const data = await res.json()
      if (!res.ok) { setCouponError(data.error ?? t('coupon_invalid')); return }
      setCouponDiscount(data.discount)
      setCouponApplied(data.code)
    } catch { setCouponError(t('coupon_error')) }
    finally { setCouponLoading(false) }
  }

  const removeCoupon = () => {
    setCouponApplied(null)
    setCouponDiscount(0)
    setCouponCode('')
    setCouponError('')
  }

  // HU-148 · cargar saldo a favor al montar (si hay sesión).
  useEffect(() => {
    fetch('/api/checkout/credit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) })
      .then((r) => r.ok ? r.json() : null)
      .then((d) => { if (d) setStoreCredit(d.storeCredit ?? 0) })
      .catch(() => {})
  }, [])

  const applyGiftCard = async () => {
    if (!giftCardCode.trim()) return
    setGiftCardError('')
    try {
      const res = await fetch('/api/checkout/credit', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: giftCardCode.trim() }),
      })
      const d = await res.json()
      if (d?.giftCard?.balance > 0) setGiftCardBalance(d.giftCard.balance)
      else { setGiftCardBalance(0); setGiftCardError(t('gift_card_invalid')) }
    } catch { setGiftCardError(t('gift_card_error')) }
  }

  const sub = subtotal()
  const isFreeShipping = shippingCfg.free_shipping_enabled && sub >= shippingCfg.free_shipping_min_amount

  const selectedRate = availableRates.find((r) => r.id === selectedRateId)
  const carrierQuotes = shippingCfg.provider === 'skydropx' && shipping.country === 'CO'
  const shippingCost = isFreeShipping || isPickup
    ? 0
    : carrierQuotes && selectedRate
      ? selectedRate.total_price
      : shippingCfg.fixed_rate

  // `total` es el monto ANTES de gift card / saldo: el servidor aplica el canje
  // y es la autoridad del cobro. Aquí solo se previsualiza el crédito.
  const taxable = Math.max(0, sub + shippingCost - couponDiscount)
  // HU-467 AC-4 · impuesto del país: discriminado si está incluido, sumado si no
  // (el servidor recalcula y es la autoridad del cobro).
  const taxRate = shippingCfg.tax?.rate ?? 0
  const taxIncluded = shippingCfg.tax?.included ?? true
  const marketTax = taxRate > 0 ? (taxIncluded ? taxable - taxable / (1 + taxRate / 100) : taxable * (taxRate / 100)) : 0
  // HU-149 · con reglas por producto/región, el servidor calcula la vista previa.
  const taxAmount = taxPreview ? taxPreview.tax : marketTax
  const total = taxPreview ? taxPreview.total : (taxIncluded ? taxable : taxable + marketTax)
  const giftCardUse = Math.min(giftCardBalance, total)
  const creditUse = useCredit ? Math.min(storeCredit, total - giftCardUse) : 0
  const creditApplied = giftCardUse + creditUse
  const displayTotal = Math.max(0, total - creditApplied)

  const taxKey = JSON.stringify([items.map((i) => [i.variantId, i.qty, i.price]), shippingCost, couponDiscount, shipping.country, shipping.department])
  useEffect(() => {
    if (!items.length) return
    const ctl = new AbortController()
    const tmr = setTimeout(() => {
      fetch('/api/checkout/tax', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctl.signal,
        body: JSON.stringify({ items: items.map((i) => ({ variant_id: i.variantId, qty: i.qty, price: i.price })), shipping: shippingCost, discount: couponDiscount, country: shipping.country, region: isPickup ? null : shipping.department }),
      }).then((r) => r.json()).then((d) => setTaxPreview(d?.active ? { tax: d.tax, total: d.total } : null)).catch(() => undefined)
    }, 400)
    return () => { clearTimeout(tmr); ctl.abort() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taxKey])

  if (items.length === 0) {
    return (
      <div className="bg-brand-cream min-h-screen pt-20 flex items-center justify-center">
        <div className="text-center">
          <p className="font-brand text-brand-primary/50 mb-4">{t('empty')}</p>
          <Link href="/shop" className="font-brand text-sm text-brand-primary underline">{t('back_to_shop')}</Link>
        </div>
      </div>
    )
  }

  async function handleConfirm() {
    setLoading(true)
    setSubmitError('')
    track('InitiateCheckout', { value: displayTotal, currency: cartCurrency, items: items.length }) // E22 · HU-330
    try {
      const res = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: contact.email,
          name: `${shipping.name} ${shipping.lastname}`,
          phone: shipping.phone,
          address: { address: shipping.address, city: shipping.city, department: shipping.department, postal_code: shipping.postal_code, country: shipping.country, neighborhood: shipping.neighborhood || null },
          items: items.map((i) => ({ variant_id: i.variantId, bundle_id: i.bundleId, product_name: i.productName, variant_label: i.variantLabel, qty: i.qty, price: i.price })),
          subtotal: sub,
          shipping_cost: shippingCost,
          discount: couponDiscount,
          coupon_code: couponApplied,
          gift_card_code: giftCardBalance > 0 ? giftCardCode.trim() : null,
          use_store_credit: useCredit,
          idempotency_key: idempotencyKeyRef.current,
          billing: billing.wants_invoice ? { ...billing, email: billing.email || contact.email } : null,
          // HU-465 · idioma del pedido (correos y comunicaciones).
          locale,
          // HU-153 · avisos por WhatsApp/SMS solo con la casilla marcada.
          messaging_opt_in: !!messagingChannel && messagingOptIn,
          // HU-110/181 · retiro en tienda.
          fulfillment: isPickup && pickupId ? { method: 'pickup', location_id: pickupId } : { method: 'shipping' },
          shipping_rate: !isPickup && selectedRate
            ? {
                id: selectedRate.id,
                carrier_name: selectedRate.carrier_name,
                service_name: selectedRate.service_name,
                days: selectedRate.days,
                total_price: selectedRate.total_price,
              }
            : null,
          total,
          payment_method: paymentMethod,
          tucompra: paymentMethod === 'tucompra'
            ? {
                method: tc.method,
                bankCode: tc.bankCode,
                bankName: tcBanks.find((b) => b.codigo === tc.bankCode)?.nombre ?? '',
                personType: tc.personType,
                phone: tc.phone || shipping.phone,
                document: tc.document,
                docType: tc.docType,
              }
            : undefined,
        }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        // Pago rechazado (402): no es un error del sistema; se muestra inline y se
        // permite reintentar con otro banco/medio sin salir del checkout.
        if (res.status === 402 || data.rejected) {
          setSubmitError(data.error || 'El pago fue rechazado. Intenta con otro banco o medio de pago.')
          setLoading(false)
          return
        }
        throw new Error(data.error || 'Error creando el pedido')
      }
      const data = await res.json()
      const order_number = data.order_number
      clearCart()
      // Guarda el pedido para recuperarlo al volver de la pasarela cuando la URL de
      // Retorno no trae el parámetro.
      try { sessionStorage.setItem('lastOrder', order_number) } catch { /* ignore */ }
      rememberPurchase({ transactionId: order_number, value: displayTotal, currency: cartCurrency, items: items.length })

      // Flujos de Tu Compra que se resuelven en la propia página.
      const flow = data?.tucompra?.flow as string | undefined
      if (flow === 'push' || flow === 'otp') {
        setTcFlow({ flow, order: order_number })
        setLoading(false)
        return
      }
      if (flow === 'voucher') {
        if (data?.tucompra?.voucher_url) { try { window.open(data.tucompra.voucher_url, '_blank') } catch { /* ignore */ } }
        window.location.href = `/checkout/confirmation?order=${order_number}`
        return
      }
      if (flow === 'confirm') {
        // PSE resuelto sin redirección (demo/inmediato): la confirmación reconcilia el estado.
        window.location.href = `/checkout/confirmation?order=${order_number}`
        return
      }
      // Redirección estándar (PSE, Wompi, MercadoPago, Bold) o pago manual.
      window.location.href = data.payment_url
        ? data.payment_url
        : `/checkout/confirmation?order=${order_number}&manual=1`
    } catch (err) {
      console.error('[checkout]', err)
      setSubmitError(err instanceof Error && err.message ? err.message : 'Ocurrió un error al procesar tu pedido. Por favor intenta de nuevo.')
      setLoading(false)
    }
  }

  // Overlay para los flujos de Tu Compra que continúan en la página (Nequi/Daviplata).
  if (tcFlow) {
    return (
      <div className="bg-brand-cream min-h-screen flex items-center justify-center px-6">
        <div className="max-w-md w-full text-center bg-white rounded-2xl border border-brand-primary/10 p-8">
          {tcFlow.flow === 'push' ? (
            <>
              <div className="w-16 h-16 rounded-full bg-brand-cream flex items-center justify-center mx-auto mb-5 text-3xl">📲</div>
              <h1 className="font-display text-brand-primary text-3xl mb-2">Aprueba el pago en Nequi</h1>
              <p className="font-brand text-brand-primary/60 mb-6">
                Abre tu app <strong>Nequi</strong> y aprueba el cobro del pedido <strong>{tcFlow.order}</strong>.
                Tienes 15 minutos. Esta página se actualizará automáticamente cuando confirmes.
              </p>
              {!tcError && (
                <div className="flex items-center justify-center gap-2 text-brand-primary/50 font-brand text-sm">
                  <span className="inline-block w-4 h-4 border-2 border-brand-primary/30 border-t-brand-primary rounded-full animate-spin" />
                  Esperando tu aprobación…
                </div>
              )}
            </>
          ) : (
            <>
              <div className="w-16 h-16 rounded-full bg-brand-cream flex items-center justify-center mx-auto mb-5 text-3xl">📱</div>
              <h1 className="font-display text-brand-primary text-3xl mb-2">Confirma con Daviplata</h1>
              <p className="font-brand text-brand-primary/60 mb-5">
                Ingresa el <strong>código OTP</strong> que Daviplata te envió para confirmar el pago del pedido <strong>{tcFlow.order}</strong>.
              </p>
              <input aria-label="Código OTP"
                type="text" inputMode="numeric" value={tcOtp}
                onChange={(e) => setTcOtp(e.target.value)} placeholder="Código OTP"
                className="w-full border border-brand-primary/20 rounded-xl px-4 py-3 font-brand text-center text-lg tracking-widest mb-3 focus:outline-none focus:border-brand-primary"
              />
              <button
                onClick={submitDaviplataOtp} disabled={tcBusy || !tcOtp.trim()}
                className="w-full bg-brand-primary text-brand-cream rounded-full py-3 font-brand font-medium hover:bg-brand-dark transition-colors disabled:opacity-50"
              >
                {tcBusy ? 'Confirmando…' : 'Confirmar pago'}
              </button>
            </>
          )}
          {tcError && <p className="font-brand text-sm text-red-600 mt-4">{tcError}</p>}
        </div>
      </div>
    )
  }

  return (
    <div className="bg-brand-cream min-h-screen pt-16">
      {/* Navbar simplificado */}
      <div className="bg-brand-cream border-b border-brand-primary/10 px-6 py-4 flex items-center justify-center">
        <Link href="/" className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-full bg-brand-primary flex items-center justify-center">
            <span className="font-display text-brand-cream text-xs font-bold">▲</span>
          </div>
        </Link>
      </div>

      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        {/* Progress */}
        <div className="flex items-center justify-center gap-4 mb-12">
          {([1, 2, 3] as Step[]).map((s, i) => (
            <div key={s} className="flex items-center gap-3">
              <div className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-brand font-bold transition-colors ${step >= s ? 'bg-brand-primary text-brand-cream' : 'bg-brand-primary/10 text-brand-primary/40'}`}>{s}</div>
              <span className={`font-brand text-sm hidden sm:block ${step >= s ? 'text-brand-primary' : 'text-brand-primary/40'}`}>
                {s === 1 ? 'Contacto' : s === 2 ? 'Envío' : 'Pago'}
              </span>
              {i < 2 && <div className="w-8 h-px bg-brand-primary/20" />}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-5 gap-8">
          {/* Formulario */}
          <div className="lg:col-span-3 space-y-6">

            {/* Paso 1: Contacto */}
            {step === 1 && (
              <div className="bg-white rounded-2xl p-6 shadow-sm">
                <h2 className="font-brand font-semibold text-brand-primary text-xl mb-5">{t('step_contact')}</h2>
                <div className="space-y-4">
                  <div>
                    <label className="font-brand text-sm font-semibold text-brand-primary block mb-1">{t('email')} *</label>
                    <input aria-label={t('email')} type="email" value={contact.email} onChange={(e) => setContact({ email: e.target.value })} placeholder={t('email_placeholder')} required
                      className="w-full border border-brand-primary/20 rounded-xl px-4 py-2.5 font-brand text-sm focus:outline-none focus:border-brand-primary" />
                  </div>
                  <button onClick={() => contact.email && setStep(2)} disabled={!contact.email}
                    className="w-full bg-brand-primary text-brand-cream rounded-full py-3 font-brand font-medium hover:bg-brand-dark transition-colors disabled:opacity-40">
                    {t('to_shipping')}
                  </button>
                </div>
              </div>
            )}

            {/* Paso 2: Envío */}
            {step === 2 && (
              <div className="bg-white rounded-2xl p-6 shadow-sm">
                <h2 className="font-brand font-semibold text-brand-primary text-xl mb-5">{isPickup ? t('step_pickup') : t('step_shipping')}</h2>
                <div className="space-y-4">
                  {/* HU-110 · envío a domicilio o retiro en tienda */}
                  {pickupPoints.length > 0 && (
                    <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('delivery_method')}>
                      {(['shipping', 'pickup'] as const).map((m) => (
                        <button key={m} type="button" role="radio" aria-checked={fulfillment === m} onClick={() => setFulfillment(m)}
                          className={`rounded-xl border-2 px-3 py-2.5 font-brand text-sm font-medium transition-colors ${fulfillment === m ? 'border-brand-primary bg-brand-cream/40 text-brand-primary' : 'border-brand-primary/10 text-brand-primary/70 hover:border-brand-primary/30'}`}>
                          {m === 'shipping' ? t('method_shipping') : t('method_pickup')}
                        </button>
                      ))}
                    </div>
                  )}
                  {isPickup && (
                    <div className="space-y-2">
                      <p className="font-brand text-sm font-semibold text-brand-primary">{t('choose_pickup')}</p>
                      {pickupPoints.map((p) => (
                        <label key={p.id} className={`flex items-start gap-3 p-3 rounded-xl border-2 transition-colors ${!p.available ? 'opacity-50 cursor-not-allowed border-brand-primary/10' : pickupId === p.id ? 'border-brand-primary bg-brand-cream/40 cursor-pointer' : 'border-brand-primary/10 hover:border-brand-primary/30 cursor-pointer'}`}>
                          <input type="radio" name="pickup_point" value={p.id} disabled={!p.available} checked={pickupId === p.id} onChange={() => setPickupId(p.id)} className="accent-brand-primary mt-1" />
                          <div>
                            <p className="font-brand text-sm font-semibold text-brand-primary">{p.name}</p>
                            {(p.address || p.city) && <p className="font-brand text-xs text-brand-primary/60">{[p.address, p.city].filter(Boolean).join(', ')}</p>}
                            {p.hours && <p className="font-brand text-xs text-brand-primary/50">{p.hours}</p>}
                            {!p.available && <p className="font-brand text-xs text-amber-700">{t('pickup_unavailable')}</p>}
                          </div>
                        </label>
                      ))}
                      <p className="font-brand text-xs text-brand-primary/50">{t('pickup_free')}</p>
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-4">
                    {[{ key: 'name', label: t('first_name'), placeholder: '' }, { key: 'lastname', label: t('last_name'), placeholder: '' }].map((f) => (
                      <div key={f.key}>
                        <label className="font-brand text-sm font-semibold text-brand-primary block mb-1">{f.label} *</label>
                        <input aria-label={f.label} type="text" value={shipping[f.key as keyof ShippingInfo]} onChange={(e) => setShipping({ ...shipping, [f.key]: e.target.value })} placeholder={f.placeholder}
                          className="w-full border border-brand-primary/20 rounded-xl px-4 py-2.5 font-brand text-sm focus:outline-none focus:border-brand-primary" />
                      </div>
                    ))}
                  </div>
                  {!isPickup && (<>
                  {/* HU-468 · País (solo si la tienda vende a más de uno) */}
                  {countries.length > 1 && (
                    <div>
                      <label className="font-brand text-sm font-semibold text-brand-primary block mb-1">{tr('address.country')} *</label>
                      <select aria-label={tr('address.country')} value={shipping.country}
                        onChange={(e) => {
                          setShipping({ ...shipping, country: e.target.value, department: '', city: '', neighborhood: '', postal_code: '' })
                          setRatesFetched(false); setAvailableRates([]); setSelectedRateId(null)
                        }}
                        className="w-full border border-brand-primary/20 rounded-xl px-4 py-2.5 font-brand text-sm focus:outline-none focus:border-brand-primary bg-white">
                        {countries.map((c) => <option key={c} value={c}>{countryName(c)}</option>)}
                      </select>
                    </div>
                  )}

                  {/* Dirección */}
                  <div>
                    <label className="font-brand text-sm font-semibold text-brand-primary block mb-1">{t('address')} *</label>
                    <input aria-label={t('address')} type="text" value={shipping.address}
                      onChange={(e) => setShipping({ ...shipping, address: e.target.value })}
                      placeholder={t('address_placeholder')}
                      className="w-full border border-brand-primary/20 rounded-xl px-4 py-2.5 font-brand text-sm focus:outline-none focus:border-brand-primary" />
                  </div>

                  {shipping.country !== 'CO' ? (
                    <RegionalAddressFields
                      value={{ country: shipping.country, department: shipping.department, city: shipping.city, neighborhood: shipping.neighborhood, postal_code: shipping.postal_code }}
                      onChange={(patch) => setShipping({ ...shipping, ...patch })}
                    />
                  ) : (<>
                  {/* Departamento y Ciudad */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <SearchableSelect
                      label={t('department')}
                      required
                      value={shipping.department}
                      options={DEPARTMENTS}
                      placeholder={t('choose_department')}
                      onChange={(dept) => {
                        setShipping({ ...shipping, department: dept, city: '' })
                        setRatesFetched(false)
                        setAvailableRates([])
                        setSelectedRateId(null)
                      }}
                    />
                    <SearchableSelect
                      label={t('city')}
                      required
                      value={shipping.city}
                      options={getCitiesForDepartment(shipping.department)}
                      placeholder={shipping.department ? t('choose_city') : t('department_first')}
                      disabled={!shipping.department}
                      onChange={(city) => {
                        setShipping({ ...shipping, city })
                        setRatesFetched(false)
                        setAvailableRates([])
                        setSelectedRateId(null)
                      }}
                    />
                  </div>

                  {/* Código postal */}
                  <div>
                    <label className="font-brand text-sm font-semibold text-brand-primary block mb-1">
                      {t('postal_code')} <span className="font-normal text-brand-primary/40">{t('optional')}</span>
                    </label>
                    <input aria-label={t('six_digits')} type="text" value={shipping.postal_code}
                      onChange={(e) => {
                        const v = e.target.value.replace(/\D/g, '').slice(0, 6)
                        setShipping({ ...shipping, postal_code: v })
                      }}
                      placeholder={t('six_digits')}
                      maxLength={6}
                      inputMode="numeric"
                      className={`w-40 border rounded-xl px-4 py-2.5 font-brand text-sm focus:outline-none transition-colors ${
                        shipping.postal_code && shipping.postal_code.length !== 6
                          ? 'border-amber-400 focus:border-amber-500'
                          : 'border-brand-primary/20 focus:border-brand-primary'
                      }`}
                    />
                    {shipping.postal_code && shipping.postal_code.length !== 6 && (
                      <p className="font-brand text-xs text-amber-600 mt-1">{t('postal_code_6')}</p>
                    )}
                  </div>
                  </>)}
                  </>)}

                  {/* Teléfono */}
                  <div>
                    <label className="font-brand text-sm font-semibold text-brand-primary block mb-1">{t('phone')} *</label>
                    <input aria-label={t('phone')} type="tel" value={shipping.phone}
                      onChange={(e) => setShipping({ ...shipping, phone: e.target.value })}
                      placeholder={`+${getRegion(shipping.country).callingCode} ${getRegion(shipping.country).phoneExample}`}
                      className="w-full border border-brand-primary/20 rounded-xl px-4 py-2.5 font-brand text-sm focus:outline-none focus:border-brand-primary" />
                    {messagingChannel && (
                      <label className="mt-2 flex items-start gap-2 font-brand text-xs text-brand-primary/70">
                        <input type="checkbox" className="mt-0.5" checked={messagingOptIn} onChange={(e) => setMessagingOptIn(e.target.checked)} />
                        <span>{t(messagingChannel === 'whatsapp' ? 'messaging_opt_in_whatsapp' : 'messaging_opt_in_sms')}</span>
                      </label>
                    )}
                  </div>

                  {/* Selector de transportadora (Skydropx) */}
                  {!isPickup && carrierQuotes && !isFreeShipping && ratesLoading && (
                    <div className="flex items-center gap-3 py-3 px-4 bg-brand-cream/50 rounded-xl">
                      <svg className="animate-spin w-4 h-4 text-brand-primary/50" fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                      </svg>
                      <p className="font-brand text-sm text-brand-primary/50">{t('rates_loading')}</p>
                    </div>
                  )}

                  {/* Error específico de cotización (total muy bajo, dirección inválida, etc.) */}
                  {!isPickup && carrierQuotes && !isFreeShipping && ratesFetched && ratesError && (
                    <p className="font-brand text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">
                      {ratesError}
                    </p>
                  )}

                  {!isPickup && carrierQuotes && !isFreeShipping && ratesFetched && !ratesError && availableRates.length === 0 && (
                    <p className="font-brand text-sm text-amber-600 bg-amber-50 rounded-xl px-4 py-3">
                      {t('rates_none')}
                    </p>
                  )}

                  {!isPickup && carrierQuotes && !isFreeShipping && availableRates.length > 0 && (
                    <div>
                      <p className="font-brand text-sm font-semibold text-brand-primary mb-2">{t('choose_carrier')}</p>
                      <div className="space-y-2">
                        {availableRates.map((rate) => (
                          <label key={rate.id} className={`flex items-center justify-between gap-4 p-3 rounded-xl border-2 cursor-pointer transition-colors ${selectedRateId === rate.id ? 'border-brand-primary bg-brand-cream/40' : 'border-brand-primary/10 hover:border-brand-primary/30'}`}>
                            <div className="flex items-center gap-3">
                              <input type="radio" name="shipping_rate" value={rate.id} checked={selectedRateId === rate.id} onChange={() => setSelectedRateId(rate.id)} className="accent-brand-primary" />
                              <div>
                                <p className="font-brand text-sm font-semibold text-brand-primary">{rate.carrier_name}</p>
                                <p className="font-brand text-xs text-brand-primary/50">{rate.service_name} · {t('business_days', { days: rate.days })}</p>
                              </div>
                            </div>
                            <span className="font-brand text-sm font-bold text-brand-primary">{fmt(rate.total_price)}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  {(() => {
                    const { name, lastname, address, city, department, phone } = shipping
                    // HU-468 · fuera de Colombia se aplican las reglas del país (CP, región, colonia, teléfono).
                    const regionalErrors = shipping.country === 'CO' ? {} : validateAddress({ ...shipping })
                    const formReady = isPickup
                      ? !!(name && lastname && phone && pickupId)
                      : !!(name && lastname && address && city && department && phone) && Object.keys(regionalErrors).length === 0
                    const needsRates = !isPickup && carrierQuotes && !isFreeShipping
                    // Show "calculate" button when form is filled but rates not yet fetched
                    const showCalculate = needsRates && formReady && !ratesFetched && !ratesLoading
                    // Can proceed if: not skydropx, or free shipping, or rates fetched (even if empty — we fallback)
                    const canProceed = formReady && (!needsRates || ratesFetched)

                    return (
                      <div className="space-y-3">
                        {showCalculate && (
                          <button
                            type="button"
                            onClick={fetchRates}
                            className="w-full border-2 border-brand-primary text-brand-primary rounded-full py-3 font-brand font-medium hover:bg-brand-primary hover:text-brand-cream transition-colors"
                          >
                            {t('see_rates')}
                          </button>
                        )}
                        <div className="flex gap-3">
                          <button onClick={() => setStep(1)} className="flex-1 border border-brand-primary/20 text-brand-primary rounded-full py-3 font-brand font-medium hover:border-brand-primary transition-colors">{t('back')}</button>
                          <button
                            onClick={() => { if (canProceed) setStep(3) }}
                            disabled={!canProceed || ratesLoading}
                            className="flex-1 bg-brand-primary text-brand-cream rounded-full py-3 font-brand font-medium hover:bg-brand-dark transition-colors disabled:opacity-40"
                          >
                            {t('to_payment')}
                          </button>
                        </div>
                      </div>
                    )
                  })()}
                </div>
              </div>
            )}

            {/* Paso 3: Pago */}
            {step === 3 && (
              <div className="bg-white rounded-2xl p-6 shadow-sm">
                <h2 className="font-brand font-semibold text-brand-primary text-xl mb-5">{t('step_payment')}</h2>
                {manualPayment ? (
                  <div className="bg-brand-yellow/20 rounded-xl p-4 mb-6">
                    <p className="font-brand font-semibold text-brand-primary mb-1">{t('manual_title')}</p>
                    <p className="font-brand text-sm text-brand-primary/70">
                      {t('manual_body')}
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="space-y-3 mb-6">
                      {gateways.map((pm) => (
                        <label key={pm.value} className={`flex items-center gap-4 p-4 rounded-xl border-2 cursor-pointer transition-colors ${paymentMethod === pm.value ? 'border-brand-primary bg-brand-cream/50' : 'border-brand-primary/10 hover:border-brand-primary/30'}`}>
                          <input type="radio" name="payment" value={pm.value} checked={paymentMethod === pm.value} onChange={() => setPaymentMethod(pm.value)} className="accent-brand-primary" />
                          <div>
                            <p className="font-brand font-semibold text-brand-primary">{pm.label}</p>
                            <p className="font-brand text-xs text-brand-primary/50">{pm.desc}</p>
                          </div>
                        </label>
                      ))}
                    </div>
                    {paymentMethod === 'tucompra' && tcMethods.length > 0 ? (
                      <div className="mb-6 space-y-3 rounded-xl border border-brand-primary/10 p-4">
                        <p className="font-brand text-sm font-semibold text-brand-primary">Medio de pago Tu Compra</p>
                        <div className="grid grid-cols-2 gap-2">
                          {tcMethods.map((m) => (
                            <label key={m} className={`flex items-center gap-2 p-3 rounded-xl border-2 cursor-pointer text-sm ${tc.method === m ? 'border-brand-primary bg-brand-cream/50' : 'border-brand-primary/10 hover:border-brand-primary/30'}`}>
                              <input type="radio" name="tcmethod" checked={tc.method === m} onChange={() => setTc((p) => ({ ...p, method: m }))} className="accent-brand-primary" />
                              <span className="font-brand text-brand-primary">{({ pse: 'PSE (débito bancario)', nequi: 'Nequi', daviplata: 'Daviplata', referenciado: 'Efectivo / referenciado', tarjeta: 'Tarjeta de crédito' } as Record<string, string>)[m] ?? m}</span>
                            </label>
                          ))}
                        </div>
                        {tc.method === 'pse' && (
                          <div className="space-y-2">
                            <select aria-label="Banco" value={tc.bankCode} onChange={(e) => setTc((p) => ({ ...p, bankCode: e.target.value }))} className="w-full border border-brand-primary/20 rounded-xl px-4 py-2.5 font-brand text-sm focus:outline-none focus:border-brand-primary">
                              <option value="">Selecciona tu banco…</option>
                              {tcBanks.map((b) => <option key={b.codigo} value={b.codigo}>{b.nombre}</option>)}
                            </select>
                            <div className="flex gap-4">
                              {([['0', 'Persona natural'], ['1', 'Persona jurídica']] as const).map(([v, l]) => (
                                <label key={v} className="flex items-center gap-2 font-brand text-sm text-brand-primary cursor-pointer">
                                  <input type="radio" name="tcperson" checked={tc.personType === v} onChange={() => setTc((p) => ({ ...p, personType: v }))} className="accent-brand-primary" />{l}
                                </label>
                              ))}
                            </div>
                          </div>
                        )}
                        {tc.method && (
                          <div className="flex gap-2">
                            <select aria-label="Tipo de documento" value={tc.docType} onChange={(e) => setTc((p) => ({ ...p, docType: e.target.value }))} className="shrink-0 border border-brand-primary/20 rounded-xl px-3 py-2.5 font-brand text-sm focus:outline-none focus:border-brand-primary">
                              <option value="1">CC</option>
                              <option value="3">CE</option>
                              <option value="4">TI</option>
                              <option value="2">NIT</option>
                              <option value="5">Pasaporte</option>
                            </select>
                            <input aria-label="Número de documento" type="text" inputMode="numeric" value={tc.document} onChange={(e) => setTc((p) => ({ ...p, document: e.target.value }))} placeholder="Número de documento" className="flex-1 border border-brand-primary/20 rounded-xl px-4 py-2.5 font-brand text-sm focus:outline-none focus:border-brand-primary" />
                          </div>
                        )}
                        {(tc.method === 'nequi' || tc.method === 'daviplata') && (
                          <input aria-label="Celular" type="tel" value={tc.phone} onChange={(e) => setTc((p) => ({ ...p, phone: e.target.value }))} placeholder="Celular (ej. 3001234567)" className="w-full border border-brand-primary/20 rounded-xl px-4 py-2.5 font-brand text-sm focus:outline-none focus:border-brand-primary" />
                        )}
                        <p className="font-brand text-[11px] text-brand-primary/40">Al confirmar te llevaremos a Tu Compra para completar el pago de forma segura.</p>
                      </div>
                    ) : (
                      <div className="bg-brand-yellow/20 rounded-xl p-4 mb-6">
                        <p className="font-brand text-sm text-brand-primary/70">
                          💡 {t('widget_hint', { gateway: gateways.find((g) => g.value === paymentMethod)?.label ?? paymentMethod })}
                        </p>
                      </div>
                    )}
                  </>
                )}
                <fieldset className="mb-6 rounded-xl border border-brand-primary/10 p-4">
                  <label className="flex items-center gap-2 font-brand text-sm text-brand-primary">
                    <input type="checkbox" checked={billing.wants_invoice} onChange={(e) => setBilling((b) => ({ ...b, wants_invoice: e.target.checked, name: b.name || `${shipping.name} ${shipping.lastname}`.trim() }))} />
                    {t('billing_toggle')}
                  </label>
                  {billing.wants_invoice && (
                    <div className="mt-3 grid gap-2 sm:grid-cols-[9rem_1fr]">
                      <select aria-label={t('billing_doc_type')} value={billing.doc_type} onChange={(e) => setBilling((b) => ({ ...b, doc_type: e.target.value }))} className="border border-brand-primary/20 rounded-xl px-3 py-2.5 font-brand text-sm">
                        {['CC', 'NIT', 'CE', 'PP', 'TI', 'DIE'].map((d) => <option key={d} value={d}>{t(`doc_${d}`)}</option>)}
                      </select>
                      <input aria-label={t('billing_doc_number')} placeholder={t('billing_doc_number')} value={billing.doc_number} onChange={(e) => setBilling((b) => ({ ...b, doc_number: e.target.value }))} className="border border-brand-primary/20 rounded-xl px-4 py-2.5 font-brand text-sm" />
                      <input aria-label={t('billing_name')} placeholder={t('billing_name')} value={billing.name} onChange={(e) => setBilling((b) => ({ ...b, name: e.target.value }))} className="sm:col-span-2 border border-brand-primary/20 rounded-xl px-4 py-2.5 font-brand text-sm" />
                      <input type="email" aria-label={t('billing_email')} placeholder={contact.email || t('billing_email')} value={billing.email} onChange={(e) => setBilling((b) => ({ ...b, email: e.target.value }))} className="sm:col-span-2 border border-brand-primary/20 rounded-xl px-4 py-2.5 font-brand text-sm" />
                      <p className="sm:col-span-2 font-brand text-[11px] text-brand-primary/50">{t('billing_hint')}</p>
                    </div>
                  )}
                </fieldset>
                {submitError && (
                  <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3">
                    <p className="font-brand text-sm text-red-700">{submitError}</p>
                  </div>
                )}
                <div className="flex gap-3">
                  <button onClick={() => setStep(2)} className="flex-1 border border-brand-primary/20 text-brand-primary rounded-full py-3 font-brand font-medium hover:border-brand-primary transition-colors">{t('back')}</button>
                  <button onClick={handleConfirm} disabled={loading} className="flex-1 bg-brand-primary text-brand-cream rounded-full py-3 font-brand font-medium hover:bg-brand-dark transition-colors disabled:opacity-50">
                    {loading ? t('processing') : t('confirm')}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Resumen lateral */}
          <div className="lg:col-span-2">
            <div className="bg-white rounded-2xl p-6 shadow-sm sticky top-24 space-y-4">
              <h3 className="font-brand font-semibold text-brand-primary">{t('summary')}</h3>

              {/* Items */}
              <div className="space-y-3">
                {items.map((item) => (
                  <div key={item.variantId} className="flex gap-3 text-sm font-brand">
                    <div className="w-12 h-12 rounded-lg bg-brand-cream flex-shrink-0 overflow-hidden">
                      {item.imageUrl
                        ? <img src={item.imageUrl} alt={item.productName} className="w-full h-full object-cover" />
                        : <div className="w-full h-full bg-brand-yellow/30" />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold text-brand-primary truncate">{item.productName}</p>
                      <p className="text-brand-primary/50">{item.variantLabel} × {item.qty}</p>
                    </div>
                    <span className="font-bold text-brand-primary whitespace-nowrap">{fmt(item.price * item.qty)}</span>
                  </div>
                ))}
              </div>

              {/* Cupón */}
              <div className="border-t border-gray-100 pt-4">
                {couponApplied ? (
                  <div className="flex items-center justify-between bg-green-50 rounded-xl px-3 py-2">
                    <div>
                      <p className="font-brand text-xs font-semibold text-green-700">🎟️ {couponApplied}</p>
                      <p className="font-brand text-xs text-green-600">−{fmt(couponDiscount)}</p>
                    </div>
                    <button onClick={removeCoupon} className="font-brand text-xs text-green-600 hover:text-red-500 transition-colors">{t('remove')}</button>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <p className="font-brand text-xs font-semibold text-brand-primary">{t('have_coupon')}</p>
                    <div className="flex gap-2">
                      <input aria-label={t('coupon_placeholder')}
                        type="text"
                        value={couponCode}
                        onChange={(e) => { setCouponCode(e.target.value.toUpperCase()); setCouponError('') }}
                        onKeyDown={(e) => e.key === 'Enter' && applyCoupon()}
                        placeholder={t('coupon_placeholder')}
                        className="flex-1 border border-gray-200 rounded-xl px-3 py-2 font-brand text-sm uppercase tracking-wider focus:outline-none focus:border-brand-primary"
                      />
                      <button
                        onClick={applyCoupon}
                        disabled={!couponCode.trim() || couponLoading}
                        className="px-4 py-2 bg-brand-primary text-brand-cream rounded-xl font-brand text-sm hover:bg-brand-dark transition-colors disabled:opacity-40"
                      >
                        {couponLoading ? '...' : t('apply')}
                      </button>
                    </div>
                    {couponError && <p className="font-brand text-xs text-red-500">{couponError}</p>}
                  </div>
                )}
              </div>

              {/* HU-148 · Gift card + saldo a favor */}
              <div className="space-y-2">
                <div className="flex gap-2">
                  <input aria-label={t('gift_card_placeholder')}
                    type="text" value={giftCardCode}
                    onChange={(e) => { setGiftCardCode(e.target.value); setGiftCardBalance(0); setGiftCardError('') }}
                    onKeyDown={(e) => e.key === 'Enter' && applyGiftCard()}
                    placeholder={t('gift_card_placeholder')}
                    className="flex-1 rounded-lg border border-brand-primary/15 px-3 py-2 font-brand text-sm focus:border-brand-primary focus:outline-none"
                  />
                  <button onClick={applyGiftCard} type="button"
                    className="font-brand text-sm border border-brand-primary/20 text-brand-primary rounded-lg px-4 py-2 hover:bg-brand-cream">
                    {t('apply')}
                  </button>
                </div>
                {giftCardError && <p className="font-brand text-xs text-red-500">{giftCardError}</p>}
                {giftCardBalance > 0 && <p className="font-brand text-xs text-green-600">🎁 {t('gift_card_valid', { amount: fmt(giftCardBalance) })}</p>}
                {storeCredit > 0 && (
                  <label className="flex items-center gap-2 font-brand text-sm text-brand-primary">
                    <input type="checkbox" checked={useCredit} onChange={(e) => setUseCredit(e.target.checked)} className="w-4 h-4 accent-brand-primary" />
                    {t('use_credit', { amount: fmt(storeCredit) })}
                  </label>
                )}
              </div>

              {/* Totales */}
              <div className="border-t border-gray-100 pt-3 space-y-2 text-sm font-brand">
                <div className="flex justify-between">
                  <span className="text-brand-primary/60">{t('subtotal')}</span>
                  <span className="text-brand-primary">{fmt(sub)}</span>
                </div>
                {couponDiscount > 0 && (
                  <div className="flex justify-between text-green-600">
                    <span>{t('discount', { code: couponApplied ?? '' })}</span>
                    <span>−{fmt(couponDiscount)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-brand-primary/60">{t('shipping')}</span>
                  <span className="text-brand-primary">
                    {isFreeShipping
                      ? <span className="text-green-600">{t('free')}</span>
                      : ratesLoading
                        ? <span className="text-brand-primary/40">{t('calculating')}</span>
                        : shippingCfg.provider === 'skydropx' && availableRates.length === 0
                          ? <span className="text-brand-primary/50">~{fmt(shippingCfg.fixed_rate)}</span>
                          : fmt(shippingCost)}
                  </span>
                </div>
                {isPickup && pickupId != null && (
                  <p className="text-xs text-brand-primary/40">{t('method_pickup')} · {pickupPoints.find((p) => p.id === pickupId)?.name}</p>
                )}
                {!isPickup && selectedRate && !isFreeShipping && (
                  <p className="text-xs text-brand-primary/40">{selectedRate.carrier_name} · {selectedRate.service_name}</p>
                )}
                {creditApplied > 0 && (
                  <div className="flex justify-between text-green-600">
                    <span>{t('credit')}</span>
                    <span>−{fmt(creditApplied)}</span>
                  </div>
                )}
                {(taxPreview ? taxPreview.tax > 0 : taxRate > 0) && !taxIncluded && (
                  <div className="flex justify-between">
                    <span className="text-brand-primary/60">{taxPreview ? t('tax_mixed') : t('tax', { rate: taxRate })}</span>
                    <span className="text-brand-primary">{fmt(taxAmount)}</span>
                  </div>
                )}
                <hr className="border-brand-primary/10" />
                <div className="flex justify-between font-bold text-brand-primary text-base">
                  <span>{t('total')}</span>
                  <span>{fmt(displayTotal)}</span>
                </div>
                {(taxPreview ? taxPreview.tax > 0 : taxRate > 0) && taxIncluded && (
                  <p className="text-xs text-brand-primary/40 text-right">{taxPreview ? t('tax_included_mixed', { amount: fmt(taxAmount) }) : t('tax_included', { rate: taxRate, amount: fmt(taxAmount) })}</p>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
