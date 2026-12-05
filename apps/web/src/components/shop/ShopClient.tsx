'use client'

import { useState, useEffect } from 'react'
import { trackBehavior } from '@/lib/behavior'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Icon } from '@merkiai/ui'
import { useCartStore } from '@/store/cart'
import { useEcommerceEnabled } from '@/components/EcommerceProvider'
import type { CartItem } from '@/store/cart'
import type { ProductWithVariants, CatalogFacets } from '@merkiai/database'
import { getProductOptions, getVariantAttrs, getVariantLabel, isColorValue, swatchColor } from '@/lib/variant-utils'
import { buildShopQuery, type ShopUrlState } from '@/lib/shop-filters'
import SearchBox from './SearchBox'
import WishlistButton from './WishlistButton'
import { useT, useFormat } from '@/components/i18n/I18nProvider'

const SORTS = [
  { value: 'destacados', label: 'sort_featured' },
  { value: 'precio-asc',  label: 'sort_price_asc' },
  { value: 'precio-desc', label: 'sort_price_desc' },
  { value: 'nombre',      label: 'sort_name' },
]

interface Props {
  products: ProductWithVariants[]   // HU-270: página actual, ya filtrada en BD
  total: number
  pageSize: number
  facets: CatalogFacets
  state: ShopUrlState
  gridVariant?: string
  colorMap?: Record<string, string>
}

const GRID_CLASSES: Record<string, string> = {
  comfortable: 'grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-6',
  compact: 'grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-4',
}

// ── Sidebar filter panel ──────────────────────────────────────────────────────

interface FilterPanelProps {
  categories: { id: number; name: string }[]
  attrFilters: { name: string; values: string[] }[]
  selectedCategory: number | null
  selectedAttrs: Record<string, string>
  onSelectCategory: (id: number | null) => void
  onToggleAttr: (opt: string, val: string) => void
  onClearFilters: () => void
  hasFilters: boolean
  colorMap?: Record<string, string>
  priceBounds: { min: number; max: number } | null
  minPrice: number | null
  maxPrice: number | null
  onApplyPrice: (min: number | null, max: number | null) => void
}

function FilterPanel({
  categories, attrFilters, selectedCategory, selectedAttrs,
  onSelectCategory, onToggleAttr, onClearFilters, hasFilters, colorMap,
  priceBounds, minPrice, maxPrice, onApplyPrice,
}: FilterPanelProps) {
  const t = useT('web.shop')
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="font-brand font-semibold text-brand-primary text-sm">{t('filters')}</h2>
        {hasFilters && (
          <button onClick={onClearFilters} className="font-brand text-xs text-brand-primary/40 hover:text-brand-primary underline transition-colors">
            {t('clear')}
          </button>
        )}
      </div>

      {/* HU-104 · rango de precio */}
      {priceBounds && priceBounds.max > priceBounds.min && (
        <PriceFilter bounds={priceBounds} minPrice={minPrice} maxPrice={maxPrice} onApply={onApplyPrice} />
      )}

      {categories.length > 1 && (
        <div>
          <p className="font-brand text-xs font-semibold text-brand-primary/50 uppercase tracking-wider mb-3">{t('category')}</p>
          <div className="space-y-1.5">
            <FilterRow label={t('all')} active={selectedCategory === null} onClick={() => onSelectCategory(null)} />
            {categories.map((c) => (
              <FilterRow key={c.id} label={c.name} active={selectedCategory === c.id}
                onClick={() => onSelectCategory(selectedCategory === c.id ? null : c.id)} />
            ))}
          </div>
        </div>
      )}

      {attrFilters.map((f) => (
        <div key={f.name}>
          <p className="font-brand text-xs font-semibold text-brand-primary/50 uppercase tracking-wider mb-3">{f.name}</p>
          {f.values.every((v) => isColorValue(v)) ? (
            <div className="flex flex-wrap gap-2">
              {f.values.map((v) => (
                <button key={v} onClick={() => onToggleAttr(f.name, v)} title={v}
                  className={`w-7 h-7 rounded-full border-2 transition-all ${
                    selectedAttrs[f.name] === v ? 'border-brand-primary scale-110 shadow-md' : 'border-transparent hover:border-brand-primary/40'
                  }`}
                  style={{ backgroundColor: swatchColor(v, colorMap) }} />
              ))}
            </div>
          ) : (
            <div className="space-y-1.5">
              {f.values.map((v) => (
                <FilterRow key={v} label={v} active={selectedAttrs[f.name] === v} onClick={() => onToggleAttr(f.name, v)} />
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

function FilterRow({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick}
      className={`w-full text-left flex items-center gap-2.5 font-brand text-sm px-3 py-2 rounded-xl transition-colors ${
        active ? 'bg-brand-primary text-brand-cream' : 'text-brand-primary hover:bg-brand-primary/5'
      }`}>
      <span className={`w-4 h-4 rounded border-2 flex items-center justify-center shrink-0 transition-colors ${
        active ? 'border-brand-cream bg-brand-cream' : 'border-brand-primary/20'
      }`}>
        {active && (
          <svg className="w-2.5 h-2.5 text-brand-primary" viewBox="0 0 10 10" fill="none">
            <path d="M1.5 5L4 7.5L8.5 2.5" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </span>
      {label}
    </button>
  )
}

function PriceFilter({ bounds, minPrice, maxPrice, onApply }: {
  bounds: { min: number; max: number }
  minPrice: number | null
  maxPrice: number | null
  onApply: (min: number | null, max: number | null) => void
}) {
  const t = useT('web.shop')
  const [lo, setLo] = useState(minPrice != null ? String(minPrice) : '')
  const [hi, setHi] = useState(maxPrice != null ? String(maxPrice) : '')
  // Re-sincroniza si cambia el estado (navegación / limpiar).
  useEffect(() => { setLo(minPrice != null ? String(minPrice) : '') }, [minPrice])
  useEffect(() => { setHi(maxPrice != null ? String(maxPrice) : '') }, [maxPrice])

  const parse = (v: string): number | null => {
    const n = Number(v)
    return v.trim() !== '' && Number.isFinite(n) && n >= 0 ? Math.round(n) : null
  }
  function apply() {
    let min = parse(lo)
    let max = parse(hi)
    if (min != null && max != null && min > max) { const t = min; min = max; max = t } // normaliza invertido
    onApply(min, max)
  }
  const inputCls = 'w-full border border-brand-primary/20 rounded-lg px-2.5 py-1.5 font-brand text-xs text-brand-primary focus:outline-none focus:border-brand-primary'

  return (
    <div>
      <p className="font-brand text-xs font-semibold text-brand-primary/50 uppercase tracking-wider mb-3">{t('price')}</p>
      <div className="flex items-center gap-2">
        <input type="number" inputMode="numeric" min={0} value={lo} onChange={(e) => setLo(e.target.value)}
          placeholder={String(bounds.min)} aria-label={t('min_price')} className={inputCls} />
        <span className="text-brand-primary/30">–</span>
        <input type="number" inputMode="numeric" min={0} value={hi} onChange={(e) => setHi(e.target.value)}
          placeholder={String(bounds.max)} aria-label={t('max_price')} className={inputCls} />
      </div>
      <button onClick={apply}
        className="mt-2 w-full font-brand text-xs border border-brand-primary text-brand-primary rounded-lg py-1.5 hover:bg-brand-primary hover:text-brand-cream transition-colors">
        {t('apply')}
      </button>
    </div>
  )
}

// ── Main component (presentacional; navega por URL → SSR, HU-270) ─────────────

export default function ShopClient({ products, total, pageSize, facets, state, gridVariant = 'comfortable', colorMap }: Props) {
  const t = useT('web.shop')
  const { money } = useFormat()
  const router = useRouter()
  const addItem = useCartStore((s) => s.addItem)
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false)

  const fmt = (n: number) =>
    money(n)

  // HU-136 · búsqueda realizada (con consentimiento de analítica).
  useEffect(() => {
    if (state.q.trim().length >= 2) trackBehavior({ type: 'search', query: state.q })
  }, [state.q])

  /** Navega con un estado parcial; resetea a página 1 salvo que se indique page. */
  function nav(partial: Partial<ShopUrlState>) {
    const next: ShopUrlState = { ...state, page: 1, ...partial }
    const qs = buildShopQuery(next)
    router.push(qs ? `?${qs}` : '?', { scroll: false })
  }

  const selectedCategory = state.categoria
  const selectedAttrs = state.attrs
  const hasPrice = state.minPrice != null || state.maxPrice != null
  const priceFacet = facets.priceBounds && facets.priceBounds.max > facets.priceBounds.min
  const hasFilters = selectedCategory !== null || Object.values(selectedAttrs).some(Boolean) || state.q.trim() !== '' || hasPrice
  const hasAnyFilters = facets.categories.length > 1 || facets.attrFilters.length > 0 || !!priceFacet
  const activeFilterCount = (selectedCategory ? 1 : 0) + Object.values(selectedAttrs).filter(Boolean).length + (hasPrice ? 1 : 0)

  function toggleAttr(opt: string, val: string) {
    const nextAttrs = { ...selectedAttrs }
    if (nextAttrs[opt] === val) delete nextAttrs[opt]
    else nextAttrs[opt] = val
    nav({ attrs: nextAttrs })
  }
  function clearFilters() { nav({ q: '', categoria: null, attrs: {}, minPrice: null, maxPrice: null }) }

  const pageCount = Math.max(1, Math.ceil(total / pageSize))

  const filterPanelProps: FilterPanelProps = {
    categories: facets.categories,
    attrFilters: facets.attrFilters,
    selectedCategory,
    selectedAttrs,
    hasFilters,
    onSelectCategory: (id) => nav({ categoria: id }),
    onToggleAttr: toggleAttr,
    onClearFilters: clearFilters,
    colorMap,
    priceBounds: facets.priceBounds,
    minPrice: state.minPrice,
    maxPrice: state.maxPrice,
    onApplyPrice: (min, max) => nav({ minPrice: min, maxPrice: max }),
  }

  return (
    <div className="min-h-screen bg-brand-cream pt-24">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">

        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between mb-8">
          <div>
            <h1 className="font-display text-brand-primary text-section">{t('catalog')}</h1>
            <p className="font-brand text-sm text-brand-primary/50 mt-1">
              {t('count', { count: total })}
              {hasFilters && <span className="ml-1 text-brand-primary/40">{t('filtered')}</span>}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-3 w-full sm:w-auto">
            {/* Búsqueda con autocompletado (HU-102) → URL → SSR */}
            <div className="flex-1 min-w-0 sm:flex-initial">
              <SearchBox initialQuery={state.q} onSearch={(q) => nav({ q })} fullWidth />
            </div>

            {hasAnyFilters && (
              <button onClick={() => setMobileFiltersOpen(true)}
                className="lg:hidden relative font-brand text-sm border border-brand-primary/20 bg-white text-brand-primary rounded-full px-4 py-2 flex items-center gap-2 hover:border-brand-primary transition-colors">
                <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 4.5h14.25M3 9h9.75M3 13.5h5.25m5.25-.75 2.25 2.25m0 0 2.25 2.25M15.75 12l2.25 2.25M12 20.25l2.25-2.25" />
                </svg>
                Filtros
                {activeFilterCount > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 w-4.5 h-4.5 bg-brand-primary text-brand-cream text-[10px] font-bold rounded-full flex items-center justify-center">
                    {activeFilterCount}
                  </span>
                )}
              </button>
            )}

            <select aria-label={t('sort_by')} value={state.orden} onChange={(e) => nav({ orden: e.target.value })}
              className="font-brand text-sm border border-brand-primary/20 rounded-full px-4 py-2 bg-white text-brand-primary focus:outline-none focus:border-brand-primary">
              {SORTS.map((s) => <option key={s.value} value={s.value}>{t(s.label)}</option>)}
            </select>
          </div>
        </div>

        <div className="flex gap-8 items-start">
          {hasAnyFilters && (
            <aside className="hidden lg:block w-56 shrink-0 sticky top-28 bg-white rounded-2xl shadow-sm p-5">
              <FilterPanel {...filterPanelProps} />
            </aside>
          )}

          <div className="flex-1 min-w-0">
            {products.length === 0 ? (
              <div className="py-24 text-center">
                <p className="font-brand text-brand-primary/40 text-xl mb-4">{t('no_results')}</p>
                {hasFilters && (
                  <button onClick={clearFilters} className="font-brand text-sm text-brand-primary underline">{t('clear_filters')}</button>
                )}
              </div>
            ) : (
              <>
                <div className={GRID_CLASSES[gridVariant] ?? GRID_CLASSES.comfortable}>
                  {products.map((product) => (
                    <ProductCard key={product.id} product={product} fmt={fmt} addItem={addItem} colorMap={colorMap} />
                  ))}
                </div>
                {pageCount > 1 && (
                  <Pager page={state.page} pageCount={pageCount} onPage={(p) => {
                    nav({ page: p })
                    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' })
                  }} />
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {mobileFiltersOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setMobileFiltersOpen(false)} aria-hidden="true" />
          <div className="absolute inset-y-0 left-0 w-72 bg-white shadow-xl overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100">
              <h2 className="font-brand font-semibold text-brand-primary">{t('filters')}</h2>
              <button onClick={() => setMobileFiltersOpen(false)} aria-label={t('close_filters')}
                className="font-brand text-sm text-brand-primary/40 hover:text-brand-primary inline-flex">
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="p-5"><FilterPanel {...filterPanelProps} /></div>
            <div className="sticky bottom-0 border-t border-gray-100 p-4 bg-white">
              <button onClick={() => setMobileFiltersOpen(false)}
                className="w-full font-brand text-sm bg-brand-primary text-brand-cream py-3 rounded-xl hover:bg-brand-dark transition-colors">
                Ver {t('count', { count: total })}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ── Pager ─────────────────────────────────────────────────────────────────────

function Pager({ page, pageCount, onPage }: { page: number; pageCount: number; onPage: (p: number) => void }) {
  const t = useT('web.shop')
  const pages: number[] = []
  const from = Math.max(1, page - 2)
  const to = Math.min(pageCount, page + 2)
  for (let i = from; i <= to; i++) pages.push(i)
  const btn = 'font-brand text-sm w-9 h-9 rounded-full flex items-center justify-center transition-colors disabled:opacity-40'

  return (
    <nav className="flex items-center justify-center gap-1.5 mt-10" aria-label={t('pagination')}>
      <button onClick={() => onPage(page - 1)} disabled={page <= 1} aria-label={t('prev_page')}
        className={`${btn} border border-brand-primary/20 text-brand-primary hover:bg-brand-primary/5`}>
        <Icon name="chevron-left" size={16} />
      </button>
      {from > 1 && (
        <>
          <button onClick={() => onPage(1)} className={`${btn} text-brand-primary hover:bg-brand-primary/5`}>1</button>
          {from > 2 && <span className="font-brand text-brand-primary/30 px-1">…</span>}
        </>
      )}
      {pages.map((p) => (
        <button key={p} onClick={() => onPage(p)} aria-current={p === page ? 'page' : undefined}
          className={`${btn} ${p === page ? 'bg-brand-primary text-brand-cream' : 'text-brand-primary hover:bg-brand-primary/5'}`}>
          {p}
        </button>
      ))}
      {to < pageCount && (
        <>
          {to < pageCount - 1 && <span className="font-brand text-brand-primary/30 px-1">…</span>}
          <button onClick={() => onPage(pageCount)} className={`${btn} text-brand-primary hover:bg-brand-primary/5`}>{pageCount}</button>
        </>
      )}
      <button onClick={() => onPage(page + 1)} disabled={page >= pageCount} aria-label={t('next_page')}
        className={`${btn} border border-brand-primary/20 text-brand-primary hover:bg-brand-primary/5`}>
        <Icon name="chevron-right" size={16} />
      </button>
    </nav>
  )
}

// ── Product card ──────────────────────────────────────────────────────────────

function ProductCard({ product, fmt, addItem, colorMap }: {
  product: ProductWithVariants
  fmt: (n: number) => string
  addItem: (item: CartItem) => void
  colorMap?: Record<string, string>
}) {
  const t = useT('web.shop')
  const ecommerceEnabled = useEcommerceEnabled() // HU-173 · modo vitrina
  const image = product.images[0]
  const activeVariants = product.variants.filter((v) => v.active)
  const defaultVariant = activeVariants[0] ?? product.variants[0]
  const opts = getProductOptions(product)

  const prices = activeVariants.map((v) => v.price)
  const minPrice = prices.length > 0 ? Math.min(...prices) : 0
  const maxPrice = prices.length > 0 ? Math.max(...prices) : 0
  const hasMultiplePrices = minPrice !== maxPrice

  const colorOpt = opts.find((o) => o.toLowerCase().includes('color') || o.toLowerCase().includes('colour'))
  const colorValues = colorOpt
    ? [...new Set(activeVariants.map((v) => getVariantAttrs(v, opts)[colorOpt]).filter(Boolean))]
    : []

  const chipOpt = opts.find((o) => o !== colorOpt)
  const chipValues = chipOpt
    ? [...new Set(activeVariants.map((v) => getVariantAttrs(v, opts)[chipOpt]).filter(Boolean))].slice(0, 4)
    : []

  const canQuickAdd = activeVariants.length === 1
  const outOfStock = !product.allow_backorder && !!defaultVariant && defaultVariant.stock === 0

  return (
    <div className="group relative bg-white rounded-2xl overflow-hidden shadow-card hover:shadow-card-hover transition-all duration-300">
      <Link href={`/shop/${product.slug}`} className="block relative overflow-hidden bg-brand-cream-warm h-56">
        {image?.url ? (
          <img src={image.url} alt={image.alt || product.name}
            className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105" />
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <span className="font-display text-brand-primary/10 text-6xl">▲</span>
          </div>
        )}
        {product.featured && (
          <span className="absolute top-3 left-3 bg-brand-primary text-brand-cream text-[10px] font-brand font-semibold px-2 py-0.5 rounded-full">
            {t('featured')}
          </span>
        )}
        <div className="absolute bottom-0 left-0 right-0 h-8 bg-white rounded-t-[60%]" />
      </Link>
      {/* HU-103 · favorito (fuera del Link para no navegar al togglear) */}
      <div className="absolute top-3 right-3">
        <WishlistButton item={{ id: product.id, slug: product.slug, name: product.name, imageUrl: image?.url ?? null, price: minPrice || null }} />
      </div>

      <div className="p-4 pt-1">
        <Link href={`/shop/${product.slug}`}>
          <p className="font-brand text-[10px] text-brand-primary/40 uppercase tracking-wider">{product.category?.name ?? ''}</p>
          <h3 className="font-brand text-base font-semibold text-brand-primary mt-0.5 group-hover:text-brand-dark transition-colors line-clamp-1">
            {product.name}
          </h3>
        </Link>

        {colorValues.length > 0 && (
          <div className="flex gap-1.5 mt-2">
            {colorValues.slice(0, 6).map((v) => (
              <div key={v} title={v} className="w-4 h-4 rounded-full border border-gray-200"
                style={{ backgroundColor: swatchColor(v, colorMap) }} />
            ))}
            {colorValues.length > 6 && (
              <span className="font-brand text-[10px] text-brand-primary/40">+{colorValues.length - 6}</span>
            )}
          </div>
        )}

        {chipValues.length > 0 && (
          <div className="flex gap-1 mt-2 flex-wrap">
            {chipValues.map((v) => (
              <span key={v} className="font-brand text-[10px] border border-brand-primary/20 text-brand-primary/60 rounded px-1.5 py-0.5">{v}</span>
            ))}
            {chipOpt && activeVariants.length > chipValues.length && (
              <span className="font-brand text-[10px] text-brand-primary/30">+{activeVariants.length - chipValues.length}</span>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2 mt-3">
          <div className="min-w-0">
            {hasMultiplePrices && <span className="font-brand text-[10px] text-brand-primary/40">{t('from')}</span>}
            <p className="font-brand font-bold text-brand-price leading-tight flex items-baseline gap-2">
              {defaultVariant ? fmt(minPrice) : '—'}
              {defaultVariant?.compare_at_price && defaultVariant.compare_at_price > defaultVariant.price && (
                <span className="font-normal text-brand-primary/40 text-xs line-through">{fmt(defaultVariant.compare_at_price)}</span>
              )}
            </p>
          </div>
          {canQuickAdd && ecommerceEnabled ? (
            outOfStock ? (
              <span className="shrink-0 whitespace-nowrap rounded-full border border-brand-primary/20 text-brand-primary/40 px-3 py-1 text-xs font-brand">{t('sold_out')}</span>
            ) : (
            <button
              onClick={() => {
                if (!defaultVariant) return
                addItem({
                  variantId: defaultVariant.id,
                  productId: product.id,
                  productSlug: product.slug,
                  productName: product.name,
                  variantLabel: getVariantLabel(defaultVariant, opts),
                  price: defaultVariant.price,
                  qty: 1,
                  stock: defaultVariant.stock,
                  allowBackorder: !!product.allow_backorder,
                  imageUrl: image?.url,
                  weight: defaultVariant.weight ?? undefined,
                  weight_kg: defaultVariant.weight_kg ?? null,
                  length_cm: defaultVariant.length_cm ?? null,
                  width_cm: defaultVariant.width_cm ?? null,
                  height_cm: defaultVariant.height_cm ?? null,
                })
              }}
              className="shrink-0 whitespace-nowrap rounded-full border border-brand-primary text-brand-primary px-3 py-1 text-xs font-brand hover:bg-brand-primary hover:text-brand-cream transition-colors">
              {t('add')}
            </button>
            )
          ) : (
            <Link href={`/shop/${product.slug}`}
              className="shrink-0 whitespace-nowrap rounded-full border border-brand-primary text-brand-primary px-3 py-1 text-xs font-brand hover:bg-brand-primary hover:text-brand-cream transition-colors">
              {t('see_options')}
            </Link>
          )}
        </div>
      </div>
    </div>
  )
}
