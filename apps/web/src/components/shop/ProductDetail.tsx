'use client'

import { useState, useMemo, useCallback, useEffect, useRef } from 'react'
import Link from 'next/link'
import { useCartStore } from '@/store/cart'
import { useEcommerceEnabled } from '@/components/EcommerceProvider'
import type { ProductWithVariants, TrustBadge } from '@merkiai/database'
import { getProductOptions, getVariantAttrs, getVariantLabel, isColorValue, swatchColor } from '@/lib/variant-utils'
import WishlistButton from './WishlistButton'
import ShareButton from './ShareButton'
import ShippingEstimator from './ShippingEstimator'
import BackInStock from './BackInStock'
import VipCountdown from './VipCountdown'
import { useT, useFormat } from '@/components/i18n/I18nProvider'

interface Props {
  product: ProductWithVariants
  related: ProductWithVariants[]
  /** Badges de confianza configurados en admin → Configuración → General. Solo se pasan los activos. */
  trustBadges?: TrustBadge[]
  /** HU-122b: disposición de la PDP resuelta desde la plantilla ('gallery-left' | 'gallery-top'). */
  layoutVariant?: string
  /** HU-283: ampliación de la galería resuelta por la plantilla ('lightbox' | 'inline-zoom' | 'off'). */
  galleryVariant?: string
  /** HU-284: tipo de CTA resuelto por la plantilla ('sticky-mobile' | 'inline'). */
  ctaVariant?: string
  /** HU-264: mapa de colores de swatch de la tienda (valor→hex). */
  colorMap?: Record<string, string>
  /** HU-285: muestra el estimador de envío (store_config.pdp_shipping_estimator). */
  showEstimator?: boolean
  /** HU-287: muestra el botón de compartir (store_config.pdp_share_enabled). */
  showShare?: boolean
  /** HU-290: acceso anticipado VIP bloqueado para este visitante (no-miembro en ventana). */
  vipLocked?: boolean
  /** HU-290: el visitante es miembro VIP con acceso dentro de la ventana. */
  vipMember?: boolean
  /** HU-291: datos de la campaña VIP viva (para countdown/badge). */
  vipCampaign?: { name: string; ends_at: string }
  /** HU-293: % de descuento de campaña para el miembro elegible (precio VIP). */
  vipDiscountPercent?: number
}

export default function ProductDetail({ product, related, trustBadges = [], layoutVariant = 'gallery-left', galleryVariant = 'lightbox', ctaVariant = 'sticky-mobile', colorMap, showEstimator = false, showShare = true, vipLocked = false, vipMember = false, vipCampaign, vipDiscountPercent = 0 }: Props) {
  // E28 · HU-465 · textos y precios en el idioma de la petición.
  const t = useT('web.pdp')
  const { money } = useFormat()
  // HU-293 · precio de campaña VIP (solo display; el total lo recalcula el
  // servidor en el checkout para evitar doble descuento).
  const vipPct = vipMember && vipDiscountPercent > 0 ? vipDiscountPercent : 0
  const vipPrice = (p: number) => (vipPct > 0 ? Math.round(p * (1 - vipPct / 100)) : p)
  const variantOpts = getProductOptions(product)
  const activeVariants = product.variants.filter((v) => v.active)

  // Initialize selected attrs.
  //
  // Starting with ALL attrs from V1 is too restrictive: for a product whose
  // variants don't form a full cartesian matrix (e.g. V1={Color:Rojo,Talla:S},
  // V2={Color:Azul,Talla:M}), pre-selecting V1 would make Color:Azul AND
  // Talla:M both appear blocked because neither pairing with the OTHER V1 attr
  // exists. Instead:
  //   • 1 active variant → pre-select all (nothing to choose).
  //   • Multi-variant → only pre-select dims that have exactly 1 unique value
  //     across all active variants (there's genuinely no choice for those).
  //     All other dims start empty; isValueAvailable then correctly shows every
  //     option as reachable.
  const initAttrs = (): Record<string, string> => {
    if (activeVariants.length === 1) {
      return getVariantAttrs(activeVariants[0], variantOpts)
    }
    const init: Record<string, string> = {}
    for (const opt of variantOpts) {
      const uniqueVals = [
        ...new Set(
          activeVariants.map((v) => getVariantAttrs(v, variantOpts)[opt]).filter(Boolean)
        ),
      ]
      if (uniqueVals.length === 1) init[opt] = uniqueVals[0]
    }
    return init
  }

  const [selectedImage, setSelectedImage] = useState(0)
  const [selectedAttrs, setSelectedAttrs] = useState<Record<string, string>>(initAttrs)
  const [qty, setQty] = useState(1)
  const [addedFeedback, setAddedFeedback] = useState(false)
  const addItem = useCartStore((s) => s.addItem)
  const ecommerceEnabled = useEcommerceEnabled() // HU-173 · modo vitrina oculta la compra

  const fmt = (n: number) => money(n)

  // Values for each option, in the order they first appear across active variants
  const optionValues = useMemo<Record<string, string[]>>(() => {
    const result: Record<string, string[]> = {}
    for (const opt of variantOpts) {
      const seen: string[] = []
      for (const v of activeVariants) {
        const val = getVariantAttrs(v, variantOpts)[opt]
        if (val && !seen.includes(val)) seen.push(val)
      }
      result[opt] = seen
    }
    return result
  }, [product.variants, variantOpts])

  // The fully-matched variant for current selections
  const selectedVariant = useMemo(() => {
    return activeVariants.find((v) => {
      const attrs = getVariantAttrs(v, variantOpts)
      return variantOpts.every((opt) => attrs[opt] === selectedAttrs[opt])
    }) ?? null
  }, [selectedAttrs, product.variants, variantOpts])

  // Is a specific value still available given the OTHER currently-selected attrs?
  function isValueAvailable(opt: string, value: string): boolean {
    const test = { ...selectedAttrs, [opt]: value }
    return activeVariants.some((v) => {
      const attrs = getVariantAttrs(v, variantOpts)
      return variantOpts.every((o) => !test[o] || attrs[o] === test[o])
    })
  }

  // Available values for an option given remaining selected attrs (excluding that option)
  const getAvailableValues = useCallback((opt: string, attrs: Record<string, string>): string[] => {
    const others = { ...attrs }
    delete others[opt]
    return (optionValues[opt] ?? []).filter((val) =>
      activeVariants.some((v) => {
        const vAttrs = getVariantAttrs(v, variantOpts)
        return vAttrs[opt] === val &&
          Object.entries(others).every(([o, ov]) => !ov || vAttrs[o] === ov)
      })
    )
  }, [activeVariants, optionValues, variantOpts])

  // Select an attribute value with cascading auto-resolution
  function handleSelectAttr(opt: string, val: string) {
    setSelectedAttrs((prev) => {
      if (prev[opt] === val) return prev  // no change

      const next: Record<string, string> = { ...prev, [opt]: val }

      // Clear any other attr whose current value is no longer compatible.
      // Iterate variantOpts explicitly — never Object.entries(next) — so that
      // non-option fields (sku, notes, etc.) don't corrupt the compatibility check.
      for (const o of variantOpts) {
        if (o === opt) continue
        const cur = next[o]
        if (!cur) continue
        const stillOk = activeVariants.some((v) => {
          const attrs = getVariantAttrs(v, variantOpts)
          return variantOpts.every((k) => !next[k] || attrs[k] === next[k])
        })
        if (!stillOk) delete next[o]
      }

      // Auto-select attrs that have only one available value
      let changed = true
      while (changed) {
        changed = false
        for (const o of variantOpts) {
          if (next[o]) continue
          const avail = getAvailableValues(o, next)
          if (avail.length === 1) {
            next[o] = avail[0]
            changed = true
          }
        }
      }

      return next
    })
  }

  const isFullySelected = variantOpts.every((o) => selectedAttrs[o])
  const missingAttrs = variantOpts.filter((o) => !selectedAttrs[o])

  // Price display: show selected variant price, or a range if not fully selected
  const priceDisplay = useMemo(() => {
    if (selectedVariant) return fmt(vipPrice(selectedVariant.price))
    const prices = activeVariants.map((v) => vipPrice(v.price))
    if (prices.length === 0) return '—'
    const min = Math.min(...prices)
    const max = Math.max(...prices)
    return min === max ? fmt(min) : t('from_price', { price: fmt(min) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedVariant, activeVariants, vipPct])

  // HU-261 · precio "antes" (oferta) de la variante seleccionada.
  // HU-293 · si hay precio VIP, el "antes" es el precio normal de la variante.
  const compareAt = vipPct > 0 && selectedVariant
    ? selectedVariant.price
    : selectedVariant && selectedVariant.compare_at_price && selectedVariant.compare_at_price > selectedVariant.price
      ? selectedVariant.compare_at_price
      : null

  // HU-262/283 · Galería unificada: imágenes del producto + imágenes propias de
  // variante (como miniaturas reales y distintas). `selectedImage` indexa esta
  // lista. Elegir una variante con imagen salta a su miniatura; hacer clic en
  // cualquier miniatura muestra esa imagen. Una sola fuente de verdad (sin el
  // doble estado anterior que dejaba miniaturas "muertas").
  const thumbs = useMemo<{ url: string; alt: string; variantId?: number }[]>(() => {
    const list = product.images.map((img, i) => ({
      url: img.url,
      alt: img.alt ?? `${product.name} ${i + 1}`,
    })) as { url: string; alt: string; variantId?: number }[]
    const seen = new Set(list.map((t) => t.url))
    for (const v of activeVariants) {
      if (v.image_url && !seen.has(v.image_url)) {
        seen.add(v.image_url)
        list.push({ url: v.image_url, alt: `${product.name} — ${getVariantLabel(v, variantOpts)}`, variantId: v.id })
      }
    }
    return list
  }, [product.images, product.variants, product.name, variantOpts])

  // Al cambiar de variante con imagen propia, enfoca su miniatura.
  useEffect(() => {
    if (!selectedVariant?.image_url) return
    const idx = thumbs.findIndex((t) => t.url === selectedVariant.image_url)
    if (idx >= 0) setSelectedImage(idx)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedVariant?.id])

  const heroImage = thumbs[selectedImage]?.url ?? product.images[0]?.url ?? null

  // HU-283 · lightbox (ampliar en ventana). Solo cuando la plantilla lo pide.
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const canZoom = galleryVariant !== 'off' && !!heroImage
  const isLightbox = galleryVariant === 'lightbox'
  const isInlineZoom = galleryVariant === 'inline-zoom'

  // Cierra el lightbox con Escape y bloquea el scroll del fondo mientras está abierto.
  useEffect(() => {
    if (!lightboxOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setLightboxOpen(false) }
    document.addEventListener('keydown', onKey)
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prevOverflow }
  }, [lightboxOpen])

  // HU-284 · barra de compra pegajosa en móvil: aparece cuando el CTA principal
  // sale de la vista. Solo cuando la plantilla elige 'sticky-mobile'.
  const ctaRef = useRef<HTMLDivElement | null>(null)
  const [showSticky, setShowSticky] = useState(false)
  const stickyEnabled = ctaVariant === 'sticky-mobile'
  useEffect(() => {
    if (!stickyEnabled) return
    const el = ctaRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const obs = new IntersectionObserver(([entry]) => setShowSticky(!entry.isIntersecting), { rootMargin: '0px' })
    obs.observe(el)
    return () => obs.disconnect()
  }, [stickyEnabled])

  const allowBackorder = !!product.allow_backorder
  const stockWarning =
    !allowBackorder && selectedVariant && selectedVariant.stock > 0 && selectedVariant.stock <= 5
      ? t('only_left', { count: selectedVariant.stock })
      : null
  const isOutOfStock = !allowBackorder && selectedVariant && selectedVariant.stock === 0
  // Tope de cantidad: el stock de la variante (salvo backorder)
  const maxQty = allowBackorder ? Infinity : (selectedVariant?.stock ?? 0)
  const atMaxQty = !allowBackorder && selectedVariant ? qty >= selectedVariant.stock : false

  // Al cambiar de variante, ajusta la cantidad al stock de la nueva (evita quedar por encima)
  useEffect(() => {
    if (!allowBackorder && selectedVariant && qty > selectedVariant.stock) {
      setQty(Math.max(1, selectedVariant.stock))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedVariant?.id])

  function handleAddToCart() {
    if (!selectedVariant || isOutOfStock || vipLocked) return // HU-290: gating VIP
    addItem({
      variantId: selectedVariant.id,
      productId: product.id,
      productSlug: product.slug,
      productName: product.name,
      variantLabel: getVariantLabel(selectedVariant, variantOpts),
      price: selectedVariant.price,
      qty: Math.min(qty, maxQty),
      stock: selectedVariant.stock,
      allowBackorder,
      imageUrl: product.images[0]?.url,
      weight: selectedVariant.weight ?? undefined,
      weight_kg: selectedVariant.weight_kg ?? null,
      length_cm: selectedVariant.length_cm ?? null,
      width_cm:  selectedVariant.width_cm  ?? null,
      height_cm: selectedVariant.height_cm ?? null,
    })
    setAddedFeedback(true)
    setTimeout(() => setAddedFeedback(false), 2000)
  }

  return (
    <div className="bg-brand-cream min-h-screen pt-20">
      {/* Breadcrumb */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-8">
        <nav className="font-brand text-sm text-brand-primary/50 flex gap-2">
          <Link href="/" className="hover:text-brand-primary transition-colors">{t('home')}</Link>
          <span>/</span>
          <Link href="/shop" className="hover:text-brand-primary transition-colors">{t('shop')}</Link>
          <span>/</span>
          <span className="text-brand-primary">{product.name}</span>
        </nav>
      </div>

      {/* Main */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className={layoutVariant === 'gallery-top'
          ? 'grid grid-cols-1 gap-10 max-w-3xl mx-auto'
          : 'grid grid-cols-1 lg:grid-cols-2 gap-12 lg:gap-16'}>

          {/* ── Galería ─────────────────────────────────────────── */}
          <div>
            <div className="aspect-square rounded-3xl overflow-hidden bg-brand-cream-warm mb-4 shadow-card group">
              {heroImage ? (
                canZoom ? (
                  <button
                    type="button"
                    onClick={() => { if (isLightbox) setLightboxOpen(true) }}
                    aria-label={isLightbox ? 'Ampliar imagen' : undefined}
                    className={`w-full h-full block ${isLightbox ? 'cursor-zoom-in' : isInlineZoom ? 'cursor-zoom-in overflow-hidden' : ''}`}
                  >
                    <img
                      src={heroImage}
                      alt={thumbs[selectedImage]?.alt ?? product.name}
                      className={`w-full h-full object-cover transition-transform duration-300 motion-reduce:transition-none ${
                        isInlineZoom ? 'group-hover:scale-150' : ''
                      }`}
                    />
                  </button>
                ) : (
                  <img
                    src={heroImage}
                    alt={thumbs[selectedImage]?.alt ?? product.name}
                    className="w-full h-full object-cover"
                  />
                )
              ) : (
                <div className="w-full h-full flex items-center justify-center">
                  <span className="font-display text-brand-primary/10 text-8xl">▲</span>
                </div>
              )}
            </div>
            {thumbs.length > 1 && (
              <div className="flex gap-3 flex-wrap">
                {thumbs.map((t, i) => (
                  <button
                    key={`${t.url}-${i}`}
                    onClick={() => setSelectedImage(i)}
                    aria-label={t.variantId ? t.alt : `Ver imagen ${i + 1}`}
                    aria-pressed={i === selectedImage}
                    className={`w-16 h-16 rounded-xl overflow-hidden border-2 transition-colors ${
                      i === selectedImage
                        ? 'border-brand-primary shadow-sm'
                        : 'border-transparent hover:border-brand-primary/40'
                    }`}
                  >
                    <img src={t.url} alt={t.alt} className="w-full h-full object-cover" />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* ── Info & selección ─────────────────────────────────── */}
          <div className="flex flex-col">
            {/* Categoría + nombre */}
            <p className="font-brand text-sm text-brand-primary/50 uppercase tracking-wider mb-1">
              {product.category?.name ?? ''}
            </p>
            <h1
              className="font-display text-brand-primary leading-none mb-4"
              style={{ fontSize: 'clamp(2rem, 4vw, 3.5rem)' }}
            >
              {product.name}
            </h1>

            {product.description && (
              <p className="font-brand text-brand-primary/70 text-sm leading-relaxed mb-6">
                {product.description}
              </p>
            )}

            <hr className="border-brand-primary/10 mb-6" />

            {/* ── Selectores de variante ──────────────────────────── */}
            {variantOpts.length > 0 && (
              <div className="space-y-5 mb-6">
                {variantOpts.map((opt) => {
                  const values = optionValues[opt] ?? []
                  if (values.length === 0) return null
                  const currentVal = selectedAttrs[opt]
                  const allColor = values.every((v) => isColorValue(v))

                  return (
                    <div key={opt}>
                      {/* Label con valor seleccionado inline */}
                      <div className="flex items-baseline gap-2 mb-2.5">
                        <span className="font-brand text-sm font-semibold text-brand-primary">
                          {opt}
                        </span>
                        {currentVal ? (
                          <span className="font-brand text-sm text-brand-primary/60">
                            — {currentVal}
                          </span>
                        ) : (
                          <span className="font-brand text-xs text-amber-600 font-medium">
                            {'· ' + t('choose_option')}
                          </span>
                        )}
                      </div>

                      {/* Pills o swatches */}
                      <div className="flex gap-2 flex-wrap">
                        {values.map((val) => {
                          const available = isValueAvailable(opt, val)
                          const selected = currentVal === val

                          if (allColor) {
                            const hex = swatchColor(val, colorMap)
                            return (
                              <button
                                key={val}
                                title={val}
                                onClick={() => handleSelectAttr(opt, val)}
                                aria-label={`${opt}: ${val}`}
                                aria-pressed={selected}
                                className={`w-9 h-9 rounded-full border-2 transition-all ${
                                  selected
                                    ? 'border-brand-primary scale-110 shadow-md'
                                    : available
                                      ? 'border-transparent hover:border-brand-primary/50 hover:scale-105'
                                      : 'border-transparent opacity-40 hover:opacity-70 hover:scale-105'
                                }`}
                                style={{ backgroundColor: hex }}
                              />
                            )
                          }

                          return (
                            <button
                              key={val}
                              onClick={() => handleSelectAttr(opt, val)}
                              aria-pressed={selected}
                              className={`
                                relative rounded-full px-4 py-2 text-sm font-brand border transition-all
                                min-h-[2.25rem] min-w-[3rem]
                                ${selected
                                  ? 'bg-brand-primary text-brand-cream border-brand-primary shadow-sm'
                                  : available
                                    ? 'border-brand-primary/30 text-brand-primary hover:border-brand-primary hover:bg-brand-primary/5'
                                    : 'border-brand-primary/10 text-brand-primary/30 hover:border-brand-primary/30 hover:text-brand-primary/50'
                                }
                              `}
                            >
                              {!available && !selected && (
                                <span
                                  aria-hidden
                                  className="absolute inset-0 flex items-center justify-center pointer-events-none"
                                >
                                  <span className="absolute w-full h-px bg-brand-primary/15 rotate-[-12deg]" />
                                </span>
                              )}
                              {val}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            {/* Resumen de selección actual */}
            {variantOpts.length > 0 && (
              <div className="mb-6">
                {isFullySelected && selectedVariant ? (
                  <p className="font-brand text-xs text-brand-primary/40">
                    {getVariantLabel(selectedVariant, variantOpts)}
                    {selectedVariant.sku ? ` · SKU ${selectedVariant.sku}` : ''}
                  </p>
                ) : missingAttrs.length > 0 ? (
                  <p className="font-brand text-xs text-amber-600/80">
                    Selecciona: {missingAttrs.join(', ')}
                  </p>
                ) : null}
              </div>
            )}

            <hr className="border-brand-primary/10 mb-6" />

            {/* Precio (HU-247 · color themeable · HU-261 · oferta) */}
            <p className="font-brand font-bold text-brand-price text-3xl mb-1 flex items-baseline gap-3">
              {priceDisplay}
              {compareAt && (
                <span className="font-brand font-normal text-brand-primary/40 text-xl line-through">{fmt(compareAt)}</span>
              )}
            </p>
            {stockWarning && (
              <p className="font-brand text-xs text-amber-600 mb-4">{stockWarning}</p>
            )}
            {isOutOfStock && (
              <p className="font-brand text-xs text-red-500 mb-4">{t('no_stock')}</p>
            )}
            {!stockWarning && !isOutOfStock && <div className="mb-6" />}

            {/* Cantidad */}
            <div className="flex items-center gap-4 mb-6">
              <p className="font-brand text-sm font-semibold text-brand-primary">{t('quantity')}</p>
              <div className="flex items-center gap-3 border border-brand-primary/20 rounded-full px-4 py-2">
                <button
                  onClick={() => setQty(Math.max(1, qty - 1))}
                  aria-label={t('decrease')}
                  className="text-brand-primary font-bold text-lg leading-none w-5 flex items-center justify-center"
                >
                  −
                </button>
                <span className="font-brand font-semibold text-brand-primary w-6 text-center select-none">
                  {qty}
                </span>
                <button
                  onClick={() => setQty(Math.min(maxQty, qty + 1))}
                  disabled={atMaxQty}
                  aria-label={t('increase')}
                  className="text-brand-primary font-bold text-lg leading-none w-5 flex items-center justify-center disabled:opacity-30 disabled:cursor-not-allowed"
                >
                  +
                </button>
              </div>
            </div>

            {/* HU-105 · avísame cuando vuelva (variante agotada sin backorder) */}
            {isOutOfStock && selectedVariant && (
              <BackInStock variantId={selectedVariant.id} />
            )}

            {/* HU-285 · estimador de envío (activable por tienda) */}
            {showEstimator && (
              <ShippingEstimator
                item={selectedVariant ? {
                  variant_id: selectedVariant.id,
                  price: selectedVariant.price,
                  qty: 1,
                  weight_kg: selectedVariant.weight_kg ?? null,
                  length_cm: selectedVariant.length_cm ?? null,
                  width_cm:  selectedVariant.width_cm  ?? null,
                  height_cm: selectedVariant.height_cm ?? null,
                } : (activeVariants[0] ? { price: activeVariants[0].price, qty: 1, weight_kg: activeVariants[0].weight_kg ?? null } : null)}
              />
            )}

            {/* CTAs */}
            <div ref={ctaRef} className="flex flex-col gap-3 mb-8">
              {/* HU-290/291 · acceso anticipado VIP */}
              {vipLocked && vipCampaign && (
                <VipCountdown endsAt={vipCampaign.ends_at} campaignName={vipCampaign.name} variant="locked" />
              )}
              {!vipLocked && vipMember && vipCampaign && (
                <VipCountdown endsAt={vipCampaign.ends_at} campaignName={vipCampaign.name} variant="member" />
              )}
              {!vipLocked && ecommerceEnabled && (
                <>
                  <button
                    onClick={handleAddToCart}
                    disabled={!isFullySelected || !!isOutOfStock}
                    className={`w-full rounded-full py-4 font-brand font-medium transition-all ${
                      addedFeedback
                        ? 'bg-green-600 text-white'
                        : 'bg-brand-primary text-brand-cream hover:bg-brand-dark disabled:opacity-40 disabled:cursor-not-allowed'
                    }`}
                  >
                    {addedFeedback
                      ? t('added')
                      : isOutOfStock
                        ? t('out_of_stock')
                        : !isFullySelected
                          ? t('choose', { option: missingAttrs[0] ?? t('an_option') })
                          : t('add_to_cart')}
                  </button>
                  <Link
                    href="/checkout"
                    onClick={handleAddToCart}
                    className={`w-full text-center border border-brand-primary text-brand-primary rounded-full py-4 font-brand font-medium transition-colors ${
                      isFullySelected && !isOutOfStock
                        ? 'hover:bg-brand-primary hover:text-brand-cream'
                        : 'opacity-40 pointer-events-none'
                    }`}
                  >
                    {t('buy_now')}
                  </Link>
                </>
              )}
              {/* HU-103 · guardar en favoritos */}
              <WishlistButton
                variant="button"
                className="w-full justify-center py-3"
                item={{ id: product.id, slug: product.slug, name: product.name, imageUrl: product.images[0]?.url ?? null, price: selectedVariant?.price ?? (activeVariants.length ? Math.min(...activeVariants.map((v) => v.price)) : null) }}
              />
              {/* HU-287 · compartir producto (activable por tienda) */}
              {showShare && <ShareButton title={product.name} />}
            </div>

            {/* Badges de confianza — configurados en admin → Configuración → General */}
            {trustBadges.length > 0 && (
              <div className="flex flex-col gap-2">
                {trustBadges.map((badge) => (
                  <p key={badge.text} className="font-brand text-sm text-brand-primary/60">
                    {badge.text}
                  </p>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* ── Productos relacionados ──────────────────────────────── */}
        {related.length > 0 && (
          <div className="mt-24">
            <h2 className="font-display text-brand-primary text-section mb-8">
              {t('you_may_like')}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
              {related.map((p) => {
                const relatedOpts = getProductOptions(p)
                const prices = p.variants.filter((pv) => pv.active).map((pv) => pv.price)
                const minPrice = prices.length > 0 ? Math.min(...prices) : 0
                const hasRange = prices.length > 1 && Math.max(...prices) !== minPrice
                const firstVariant = p.variants.find((v) => v.active)
                return (
                  <Link
                    key={p.id}
                    href={`/shop/${p.slug}`}
                    className="group bg-white rounded-2xl overflow-hidden shadow-card hover:shadow-card-hover transition-shadow"
                  >
                    <div className="h-48 bg-brand-cream overflow-hidden">
                      {p.images[0]?.url ? (
                        <img
                          src={p.images[0].url}
                          alt={p.name}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <span className="font-display text-brand-primary/10 text-4xl">▲</span>
                        </div>
                      )}
                    </div>
                    <div className="p-4">
                      <p className="font-brand font-semibold text-brand-primary">{p.name}</p>
                      {prices.length > 0 && (
                        <p className="font-brand font-bold text-brand-primary mt-1">
                          {hasRange ? 'Desde ' : ''}{fmt(minPrice)}
                        </p>
                      )}
                      {firstVariant && (
                        <p className="font-brand text-xs text-brand-primary/40 mt-0.5">
                          {getVariantLabel(firstVariant, relatedOpts)}
                        </p>
                      )}
                    </div>
                  </Link>
                )
              })}
            </div>
          </div>
        )}
      </div>

      {/* HU-283 · Lightbox de la galería */}
      {isLightbox && lightboxOpen && heroImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Imagen ampliada de ${product.name}`}
          onClick={() => setLightboxOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
        >
          <button
            type="button"
            onClick={() => setLightboxOpen(false)}
            aria-label={t('close')}
            autoFocus
            className="absolute top-4 right-4 w-11 h-11 rounded-full bg-white/10 text-white text-2xl leading-none flex items-center justify-center hover:bg-white/20 focus:outline-none focus:ring-2 focus:ring-white"
          >
            ×
          </button>
          <img
            src={heroImage}
            alt={thumbs[selectedImage]?.alt ?? product.name}
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[90vh] object-contain rounded-lg"
          />
        </div>
      )}

      {/* HU-284 · Barra de compra pegajosa en móvil (oculta si el acceso VIP bloquea la compra) */}
      {stickyEnabled && showSticky && !vipLocked && ecommerceEnabled && (
        <div className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-brand-cream/95 backdrop-blur border-t border-brand-primary/10 shadow-[0_-4px_12px_rgba(0,0,0,0.06)] px-4 py-3 flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="font-brand text-xs text-brand-primary/60 truncate">{product.name}</p>
            <p className="font-brand font-bold text-brand-price text-lg leading-tight">{priceDisplay}</p>
          </div>
          <button
            onClick={handleAddToCart}
            disabled={!isFullySelected || !!isOutOfStock}
            className={`shrink-0 rounded-full px-6 py-3 font-brand font-medium transition-all ${
              addedFeedback
                ? 'bg-green-600 text-white'
                : 'bg-brand-primary text-brand-cream hover:bg-brand-dark disabled:opacity-40 disabled:cursor-not-allowed'
            }`}
          >
            {addedFeedback
              ? t('added')
              : isOutOfStock
                ? t('out_of_stock')
                : !isFullySelected
                  ? t('choose', { option: missingAttrs[0] ?? t('an_option') })
                  : t('add_to_cart')}
          </button>
        </div>
      )}
    </div>
  )
}
