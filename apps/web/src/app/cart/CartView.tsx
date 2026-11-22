'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { Icon } from '@merkiai/ui'
import { useCartStore } from '@/store/cart'
import { useT, useFormat } from '@/components/i18n/I18nProvider'

interface ShippingPublicConfig {
  provider: 'fixed' | 'skydropx'
  fixed_rate: number
  free_shipping_enabled: boolean
  free_shipping_min_amount: number
}

const FALLBACK_CONFIG: ShippingPublicConfig = {
  provider: 'fixed',
  fixed_rate: 8000,
  free_shipping_enabled: true,
  free_shipping_min_amount: 100000,
}

interface Props {
  /** HU-122c: densidad del carrito resuelta desde la plantilla ('comfortable' | 'compact'). */
  density?: string
}

export default function CartView({ density = 'comfortable' }: Props) {
  const compact = density === 'compact'
  const d = {
    rows: compact ? 'space-y-2' : 'space-y-4',
    card: compact ? 'bg-white rounded-xl p-3 shadow-sm flex gap-3' : 'bg-white rounded-2xl p-5 shadow-sm flex gap-5',
    thumb: compact ? 'w-14 h-14 rounded-lg bg-brand-cream flex-shrink-0 overflow-hidden' : 'w-20 h-20 rounded-xl bg-brand-cream flex-shrink-0 overflow-hidden',
  }
  const { items, removeItem, updateQty, subtotal, clearCart } = useCartStore()
  const t = useT('web.cart')
  const { money } = useFormat()
  const [shippingCfg, setShippingCfg] = useState<ShippingPublicConfig>(FALLBACK_CONFIG)
  const [cfgLoaded, setCfgLoaded] = useState(false)

  useEffect(() => {
    fetch('/api/shipping/config')
      .then((r) => r.ok ? r.json() : null)
      .then((data) => { if (data) setShippingCfg(data) })
      .catch(() => {})
      .finally(() => setCfgLoaded(true))
  }, [])

  const fmt = (n: number) => money(n)

  const sub = subtotal()

  // Envío gratis si está habilitado y el subtotal supera el umbral
  const isFreeShipping =
    shippingCfg.free_shipping_enabled && sub >= shippingCfg.free_shipping_min_amount

  // Para Skydropx en el carrito mostramos la tarifa fija como estimado
  // (el costo real se calcula en el checkout al ingresar la dirección)
  const shippingCost = isFreeShipping ? 0 : shippingCfg.fixed_rate
  const total = sub + shippingCost

  // Cuánto falta para el envío gratis
  const amountToFreeShipping =
    shippingCfg.free_shipping_enabled && !isFreeShipping
      ? shippingCfg.free_shipping_min_amount - sub
      : 0

  if (items.length === 0) {
    return (
      <div className="bg-brand-cream min-h-screen pt-20 flex flex-col items-center justify-center gap-6">
        <div className="text-brand-primary/20">
          <svg className="w-24 h-24" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" />
          </svg>
        </div>
        <h1 className="font-display text-brand-primary text-3xl">{t('empty')}</h1>
        <p className="font-brand text-brand-primary/50">{t('empty_hint')}</p>
        <Link href="/shop" className="bg-brand-primary text-brand-cream rounded-full px-8 py-3 font-brand font-medium hover:bg-brand-dark transition-colors">
          {t('explore')}
        </Link>
      </div>
    )
  }

  return (
    <div className="bg-brand-cream min-h-screen pt-20">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <h1 className="font-display text-brand-primary text-section mb-10">{t('title')}</h1>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          {/* Items */}
          <div className={`lg:col-span-2 ${d.rows}`}>
            {items.map((item) => (
              <div key={item.variantId} className={d.card}>
                <div className={d.thumb}>
                  {item.imageUrl ? (
                    <img src={item.imageUrl} alt={item.productName} className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full bg-brand-yellow/30" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-brand font-semibold text-brand-primary">{item.productName}</p>
                  <p className="font-brand text-xs text-brand-primary/50 mt-0.5">{item.variantLabel}</p>
                  <div className={`flex items-center justify-between ${compact ? 'mt-1.5' : 'mt-3'}`}>
                    <span className="font-brand font-bold text-brand-primary">{fmt(item.price * item.qty)}</span>
                    <div className="flex items-center gap-3">
                      <div className="flex flex-col items-end">
                        <div className="flex items-center gap-2 border border-brand-primary/20 rounded-full px-3 py-1">
                          <button onClick={() => updateQty(item.variantId, item.qty - 1)} className="text-brand-primary font-bold" aria-label={t('remove_one', { name: item.productName })}>−</button>
                          <span className="font-brand text-sm w-5 text-center" aria-live="polite">{item.qty}</span>
                          <button
                            onClick={() => updateQty(item.variantId, item.qty + 1)}
                            disabled={!item.allowBackorder && item.stock != null && item.qty >= item.stock}
                            className="text-brand-primary font-bold disabled:opacity-30 disabled:cursor-not-allowed"
                            aria-label={t('add_one', { name: item.productName })}
                          >
                            +
                          </button>
                        </div>
                        {!item.allowBackorder && item.stock != null && item.qty >= item.stock && (
                          <span className="font-brand text-[11px] text-amber-600 mt-1">{t('max_available', { count: item.stock })}</span>
                        )}
                      </div>
                      <button onClick={() => removeItem(item.variantId)} className="text-brand-primary/30 hover:text-red-500 transition-colors" aria-label={t('remove_item', { name: item.productName })}>
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden="true">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                        </svg>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ))}

            <div className="flex justify-between items-center pt-2">
              <Link href="/shop" className="font-brand text-sm text-brand-primary/60 hover:text-brand-primary transition-colors">
                {t('keep_shopping')}
              </Link>
              <button onClick={clearCart} className="font-brand text-sm text-red-400 hover:text-red-600 transition-colors">
                {t('clear')}
              </button>
            </div>
          </div>

          {/* Resumen */}
          <div className="bg-white rounded-2xl p-6 shadow-sm h-fit sticky top-24">
            <h2 className="font-brand font-semibold text-brand-primary text-lg mb-5">{t('summary')}</h2>

            {/* Barra de progreso hacia envío gratis */}
            {shippingCfg.free_shipping_enabled && !isFreeShipping && cfgLoaded && (
              <div className="mb-4">
                <div className="h-1.5 bg-brand-primary/10 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-green-500 rounded-full transition-all"
                    style={{ width: `${Math.min((sub / shippingCfg.free_shipping_min_amount) * 100, 100)}%` }}
                  />
                </div>
                <p className="font-brand text-xs text-brand-primary/50 mt-1.5">
                  {(() => {
                    const amount = fmt(amountToFreeShipping)
                    const [before, after = ''] = t('free_shipping_missing', { amount }).split(amount)
                    return <>{before}<strong>{amount}</strong>{after}</>
                  })()}
                </p>
              </div>
            )}

            <div className="space-y-3 mb-5">
              <div className="flex justify-between font-brand text-sm">
                <span className="text-brand-primary/60">{t('subtotal')}</span>
                <span className="text-brand-primary font-medium">{fmt(sub)}</span>
              </div>
              <div className="flex justify-between font-brand text-sm">
                <span className="text-brand-primary/60">{t('shipping')}</span>
                <span className="text-brand-primary font-medium">
                  {!cfgLoaded ? (
                    <span className="text-brand-primary/30">{t('calculating')}</span>
                  ) : isFreeShipping ? (
                    <span className="text-green-600">{t('free')}</span>
                  ) : shippingCfg.provider === 'skydropx' ? (
                    <span className="text-brand-primary/60">
                      ~{fmt(shippingCfg.fixed_rate)}
                      <span className="block text-xs font-normal text-brand-primary/40">{t('estimated')}</span>
                    </span>
                  ) : (
                    fmt(shippingCost)
                  )}
                </span>
              </div>
              <hr className="border-brand-primary/10" />
              <div className="flex justify-between font-brand font-bold text-brand-primary text-lg">
                <span>{t('total')}</span>
                <span>{fmt(total)}</span>
              </div>
            </div>

            {/* Cupón */}
            <div className="flex gap-2 mb-5">
              <input aria-label={t('coupon_placeholder')}
                type="text"
                placeholder={t('coupon_placeholder')}
                className="flex-1 border border-brand-primary/20 rounded-xl px-3 py-2 font-brand text-sm focus:outline-none focus:border-brand-primary"
              />
              <button className="border border-brand-primary text-brand-primary rounded-xl px-4 py-2 font-brand text-sm hover:bg-brand-primary hover:text-brand-cream transition-colors">
                {t('apply')}
              </button>
            </div>

            <Link
              href="/checkout"
              className="block w-full text-center bg-brand-primary text-brand-cream rounded-full py-3.5 font-brand font-medium hover:bg-brand-dark transition-colors"
            >
              {t('checkout')}
            </Link>

            <div className="mt-4 flex flex-col gap-1">
              <p className="font-brand text-xs text-brand-primary/40 text-center inline-flex items-center justify-center gap-1.5"><Icon name="lock" size={13} /> {t('secure')}</p>
              <div className="flex justify-center gap-3 mt-1">
                <span className="font-brand text-xs text-brand-primary/40">Wompi</span>
                <span className="font-brand text-xs text-brand-primary/40">·</span>
                <span className="font-brand text-xs text-brand-primary/40">MercadoPago</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
