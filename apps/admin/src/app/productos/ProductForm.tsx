'use client'

import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import ImageUpload from '@/components/ImageUpload'
import { Icon } from '@merkiai/ui'
import type { VariantType } from '@merkiai/database'
import { useDragReorder } from '@/lib/useDragReorder'
import { formatNumber } from '@merkiai/i18n'
import { T } from '@merkiai/ui'
import { useTx } from '@merkiai/ui'
import AIProductCopyPanel from './AIProductCopyPanel'

// ── Helpers ───────────────────────────────────────────────────────────────────

function toSlug(str: string) {
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
}

/**
 * Genera el producto cartesiano de los arrays dados.
 * Ej: [['Claro','Oscuro'],['250g','500g']] → [['Claro','250g'],['Claro','500g'],['Oscuro','250g'],…]
 */
function cartesian(arrays: string[][]): string[][] {
  if (arrays.length === 0) return [[]]
  return arrays.reduce<string[][]>(
    (acc, arr) => acc.flatMap((prev) => arr.map((val) => [...prev, val])),
    [[]]
  )
}

// ── Tipos ─────────────────────────────────────────────────────────────────────

interface Variant {
  id?: number
  attributes: Record<string, string>  // { "Color": "Rojo", "Talla": "M" }
  price: string
  compare_at_price: string
  image_url: string
  stock: string
  sku: string
  active: boolean
  weight_kg: string
  length_cm: string
  width_cm: string
  height_cm: string
  /** HU-510 · venta por peso en la caja (undefined = la base aún no tiene los campos). */
  sold_by_weight?: boolean
  weight_unit?: 'kg' | 'g' | 'lb'
  scale_plu?: string | null
  /** HU-511 · serial o lote al vender (undefined = la base aún no tiene el campo). */
  tracking?: 'none' | 'serial' | 'lot'
  _delete?: boolean
}

interface Category { id: number; name: string }

interface ProductForm {
  name: string
  slug: string
  description: string
  category_id: string
  tax_class_id: string
  featured: boolean
  active: boolean
  allow_backorder: boolean
  seo_title: string
  seo_desc: string
  images: string[]
  selectedTypeIds: number[]   // IDs de los VariantType elegidos para este producto
  variants: Variant[]
}

interface Props {
  product?: any
  categories: Category[]
  /** HU-149 · clases de impuesto de la tienda (vacío = sin motor de impuestos). */
  taxClasses?: Array<{ id: number; name: string; is_default: boolean }>
  variantTypes: VariantType[]
  /** IA-01 · muestra «Sugerir textos con IA» (hay IA configurada en el ambiente). */
  aiEnabled?: boolean
}

// ── Estado vacío ──────────────────────────────────────────────────────────────

function emptyVariant(attrs: Record<string, string> = {}): Variant {
  return { attributes: attrs, price: '', compare_at_price: '', image_url: '', stock: '0', sku: '', active: true, weight_kg: '', length_cm: '', width_cm: '', height_cm: '' }
}

function parseExistingTypeIds(product: any, variantTypes: VariantType[]): number[] {
  const opts: string[] = Array.isArray(product?.variant_options) ? product.variant_options : []
  if (opts.length === 0) return []
  return variantTypes.filter((vt) => opts.includes(vt.name)).map((vt) => vt.id)
}

function parseExistingVariants(product: any): Variant[] {
  if (!product?.variants?.length) return []
  return product.variants.map((v: any) => ({
    id: v.id,
    attributes: v.attributes ?? {},
    price: v.price?.toString() ?? '',
    compare_at_price: v.compare_at_price?.toString() ?? '',
    image_url: v.image_url ?? '',
    stock: v.stock?.toString() ?? '0',
    sku: v.sku ?? '',
    active: v.active ?? true,
    weight_kg: v.weight_kg?.toString() ?? '',
    length_cm: v.length_cm?.toString() ?? '',
    width_cm:  v.width_cm?.toString()  ?? '',
    height_cm: v.height_cm?.toString() ?? '',
    ...(v.tracking !== undefined ? { tracking: v.tracking ?? 'none' } : {}),
    ...(v.sold_by_weight !== undefined ? { sold_by_weight: !!v.sold_by_weight, weight_unit: v.weight_unit ?? 'kg', scale_plu: v.scale_plu ?? '' } : {}),
  }))
}

// ── Componente principal ──────────────────────────────────────────────────────

export default function ProductForm({ product, categories, variantTypes, aiEnabled = false, taxClasses = [] }: Props) {
  const tx = useTx()
  const router = useRouter()
  const isEdit = !!product?.id

  const [form, setForm] = useState<ProductForm>(() => ({
    name:          product?.name ?? '',
    slug:          product?.slug ?? '',
    description:   product?.description ?? '',
    category_id:   product?.category_id?.toString() ?? '',
    tax_class_id:  (product as { tax_class_id?: number | null } | undefined)?.tax_class_id?.toString() ?? '',
    featured:      product?.featured ?? false,
    active:        product?.active ?? true,
    allow_backorder: product?.allow_backorder ?? false,
    seo_title:     product?.seo_title ?? '',
    seo_desc:      product?.seo_desc ?? '',
    images:        product?.images?.map((img: any) => (typeof img === 'string' ? img : img.url)).filter(Boolean) ?? [''],
    selectedTypeIds: parseExistingTypeIds(product, variantTypes),
    variants:      parseExistingVariants(product).length > 0
      ? parseExistingVariants(product)
      : [emptyVariant()],
  }))

  const [slugTouched, setSlugTouched] = useState(isEdit)
  const [saving, setSaving]           = useState(false)
  const [uploadsInProgress, setUploadsInProgress] = useState(0)
  const [error, setError]             = useState('')
  const [showDims, setShowDims]       = useState(false)

  // HU-126 · reordenar imágenes por arrastre (la primera = principal, posición 0).
  const imgDnd = useDragReorder((from, to) =>
    setForm((f) => ({ ...f, images: imgDnd.arrayMove(f.images, from, to) })),
  )

  // Auto-slug
  useEffect(() => {
    if (!slugTouched) setForm((f) => ({ ...f, slug: toSlug(f.name) }))
  }, [form.name, slugTouched])

  // ── Selección de tipos ─────────────────────────────────────────────────────

  function toggleType(id: number) {
    setForm((f) => {
      const next = f.selectedTypeIds.includes(id)
        ? f.selectedTypeIds.filter((x) => x !== id)
        : [...f.selectedTypeIds, id]
      return { ...f, selectedTypeIds: next }
    })
  }

  /** Tipos seleccionados en orden de selección */
  const selectedTypes = form.selectedTypeIds
    .map((id) => variantTypes.find((vt) => vt.id === id))
    .filter(Boolean) as VariantType[]

  // ── Generación de combinaciones ─────────────────────────────────────────────

  const generateMatrix = useCallback(() => {
    if (selectedTypes.length === 0) {
      setForm((f) => ({ ...f, variants: [emptyVariant()] }))
      return
    }

    const typeValues = selectedTypes.map((t) => t.values)
    const combos = cartesian(typeValues)

    setForm((f) => {
      // Preservar datos de variantes existentes que coincidan por atributos
      const existing = f.variants.filter((v) => !v._delete)

      const newVariants: Variant[] = combos.map((combo) => {
        const attrs: Record<string, string> = {}
        selectedTypes.forEach((t, i) => { attrs[t.name] = combo[i] })

        // Buscar si ya hay una variante con estos atributos exactos
        const match = existing.find((v) =>
          Object.entries(attrs).every(([k, val]) => v.attributes[k] === val)
        )

        return match
          ? { ...match, attributes: attrs }
          : emptyVariant(attrs)
      })

      return { ...f, variants: newVariants }
    })
  }, [selectedTypes])

  // ── Edición de variantes ───────────────────────────────────────────────────

  function updateVariant(index: number, field: keyof Variant, value: any) {
    setForm((f) => {
      const variants = [...f.variants]
      variants[index] = { ...variants[index], [field]: value }
      return { ...f, variants }
    })
  }

  /** Fija el valor de un atributo (tipo de variante) de una variante concreta. */
  function setVariantAttr(index: number, typeName: string, value: string) {
    setForm((f) => {
      const variants = [...f.variants]
      variants[index] = { ...variants[index], attributes: { ...variants[index].attributes, [typeName]: value } }
      return { ...f, variants }
    })
  }

  function removeVariant(index: number) {
    setForm((f) => {
      const variants = [...f.variants]
      if (variants[index].id) {
        variants[index] = { ...variants[index], _delete: true }
      } else {
        variants.splice(index, 1)
      }
      return { ...f, variants }
    })
  }

  function addManualVariant() {
    const attrs: Record<string, string> = {}
    selectedTypes.forEach((t) => { attrs[t.name] = '' })
    setForm((f) => ({ ...f, variants: [...f.variants, emptyVariant(attrs)] }))
  }

  const visibleVariants = form.variants.filter((v) => !v._delete)

  // ── Submit ─────────────────────────────────────────────────────────────────

  function handleUploadStateChange(uploading: boolean) {
    setUploadsInProgress((n) => uploading ? n + 1 : Math.max(0, n - 1))
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!form.name.trim()) { setError(tx("El nombre del producto es obligatorio")); return }
    if (!form.slug.trim()) { setError(tx("El slug es obligatorio")); return }
    if (uploadsInProgress > 0) { setError(tx("Espera a que termine de subir la imagen")); return }
    if (visibleVariants.length === 0) { setError(tx("Debes agregar al menos una variante")); return }
    const pricesMissing = visibleVariants.some((v) => !v.price || Number(v.price) <= 0)
    if (pricesMissing) { setError(tx("Todas las variantes deben tener un precio mayor a 0")); return }

    setSaving(true)
    setError('')

    const variantOptions = selectedTypes.map((t) => t.name)

    const payload = {
      ...form,
      category_id: form.category_id ? Number(form.category_id) : null,
      ...(taxClasses.length ? { tax_class_id: form.tax_class_id ? Number(form.tax_class_id) : null } : {}),
      images: form.images.filter(Boolean).map((url) => ({ url })),
      variant_options: variantOptions,
      variants: form.variants.map((v) => ({
        ...v,
        price:     Number(v.price),
        compare_at_price: v.compare_at_price ? Number(v.compare_at_price) : null,
        stock:     Number(v.stock),
        weight_kg: v.weight_kg ? Number(v.weight_kg) : null,
        length_cm: v.length_cm ? Number(v.length_cm) : null,
        width_cm:  v.width_cm  ? Number(v.width_cm)  : null,
        height_cm: v.height_cm ? Number(v.height_cm) : null,
        attributes: Object.keys(v.attributes).length > 0 ? v.attributes : null,
      })),
    }

    const url    = isEdit ? `/api/admin/products/${product.id}` : '/api/admin/products'
    const method = isEdit ? 'PATCH' : 'POST'

    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })

    if (!res.ok) {
      const data = await res.json()
      const msg = data.error ?? 'Error al guardar'
      setError(
        msg.toLowerCase().includes('slug') || msg.toLowerCase().includes('duplicate')
          ? tx("El slug \"{slug}\" ya está en uso. Cámbialo manualmente.", { slug: form.slug })
          : msg
      )
      setSaving(false)
      return
    }

    router.push('/productos')
    router.refresh()
  }

  async function handleDelete() {
    if (!confirm('¿Eliminar este producto y todas sus variantes? Esta acción no se puede deshacer.')) return
    setSaving(true)
    const res = await fetch(`/api/admin/products/${product.id}`, { method: 'DELETE' })
    if (!res.ok) {
      const data = await res.json()
      setError(data.error ?? 'Error al eliminar')
      setSaving(false)
      return
    }
    router.push('/productos')
    router.refresh()
  }

  const fmt = (n: string) => {
    const num = Number(n)
    return isNaN(num) ? '' : formatNumber(num)
  }

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <form onSubmit={handleSubmit} className="space-y-8 max-w-4xl">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <button
            type="button"
            onClick={() => router.push('/productos')}
            className="font-brand text-sm text-brand-primary/50 hover:text-brand-primary mb-2 flex items-center gap-1"
          >
            <Icon name="chevron-left" size={14} /> <T>Volver a productos</T>
          </button>
          <h1 className="font-display text-brand-primary text-2xl">
            {isEdit ? `Editar: ${product.name}` : tx("Nuevo producto")}
          </h1>
        </div>
        <div className="flex gap-3">
          {isEdit && (
            <button
              type="button"
              onClick={handleDelete}
              disabled={saving}
              className="font-brand text-sm text-red-500 border border-red-200 px-4 py-2 rounded-xl hover:bg-red-50 transition-colors"
            >
              <T>Eliminar</T>
            </button>
          )}
          <button
            type="submit"
            disabled={saving || uploadsInProgress > 0}
            className="font-brand text-sm bg-brand-primary text-brand-cream px-5 py-2 rounded-xl hover:bg-brand-dark transition-colors disabled:opacity-50"
          >
            {saving ? 'Guardando...' : uploadsInProgress > 0 ? tx("Subiendo imagen...") : isEdit ? tx("Guardar cambios") : tx("Crear producto")}
          </button>
        </div>
      </div>

      {error && <p className="font-brand text-sm text-red-500 bg-red-50 rounded-xl px-5 py-3">{error}</p>}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* ── Columna principal ── */}
        <div className="lg:col-span-2 space-y-6">

          {/* Información general */}
          <section className="bg-white rounded-2xl p-6 shadow-sm space-y-4">
            <h2 className="font-brand font-semibold text-brand-primary"><T>Información general</T></h2>

            <div>
              <label className="font-brand text-xs text-brand-primary/50 block mb-1"><T>Nombre del producto *</T></label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                className="w-full border border-gray-200 rounded-xl px-4 py-2.5 font-brand text-sm text-brand-primary focus:outline-none focus:border-brand-primary"
                placeholder={tx("Nombre del producto")}
              />
            </div>

            <div>
              <label className="font-brand text-xs text-brand-primary/50 block mb-1"><T>Slug *</T></label>
              <input
                type="text"
                required
                value={form.slug}
                onChange={(e) => { setSlugTouched(true); setForm((f) => ({ ...f, slug: toSlug(e.target.value) })) }}
                className="w-full border border-gray-200 rounded-xl px-4 py-2.5 font-brand text-sm text-brand-primary/60 focus:outline-none focus:border-brand-primary"
              />
              <p className="font-brand text-xs text-brand-primary/30 mt-1"><T>URL: /shop/</T>{form.slug}</p>
            </div>

            <div>
              <label className="font-brand text-xs text-brand-primary/50 block mb-1"><T>Descripción</T></label>
              <textarea
                rows={4}
                value={form.description}
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                className="w-full border border-gray-200 rounded-xl px-4 py-2.5 font-brand text-sm text-brand-primary focus:outline-none focus:border-brand-primary resize-none"
                placeholder={tx("Descripción del producto...")}
              />
            </div>

            {aiEnabled && (
              <AIProductCopyPanel
                getFacts={() => {
                  const options: Record<string, string[]> = {}
                  for (const v of form.variants) {
                    if (v._delete) continue
                    for (const [k, val] of Object.entries(v.attributes ?? {})) {
                      if (!val) continue
                      options[k] = Array.from(new Set([...(options[k] ?? []), val]))
                    }
                  }
                  return {
                    name: form.name,
                    category: categories.find((c) => String(c.id) === String(form.category_id))?.name,
                    options,
                    notes: form.description,
                  }
                }}
                onApply={(patch) => setForm((f) => ({ ...f, ...patch }))}
              />
            )}
          </section>

          {/* Tipos de variante */}
          <section className="bg-white rounded-2xl p-6 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-brand font-semibold text-brand-primary"><T>Tipos de variante</T></h2>
                <p className="font-brand text-xs text-brand-primary/40 mt-0.5">
                  <T>Selecciona los atributos que diferencian las variantes de este producto.</T>
                </p>
              </div>
              <a
                href="/variantes"
                target="_blank"
                className="font-brand text-xs text-brand-primary/50 hover:text-brand-primary transition-colors inline-flex items-center gap-1"
              >
                <T>Gestionar tipos</T> <Icon name="external" size={12} />
              </a>
            </div>

            {variantTypes.length === 0 ? (
              <p className="font-brand text-sm text-brand-primary/40 text-center py-4">
                <T>No hay tipos de variante.</T> <a href="/variantes" className="text-brand-primary underline"><T>Crea uno primero.</T></a>
              </p>
            ) : (
              <>
                <div className="flex flex-wrap gap-2">
                  {variantTypes.map((vt) => {
                    const selected = form.selectedTypeIds.includes(vt.id)
                    return (
                      <button
                        key={vt.id}
                        type="button"
                        onClick={() => toggleType(vt.id)}
                        className={`font-brand text-sm px-4 py-2 rounded-xl border-2 transition-all ${
                          selected
                            ? 'border-brand-primary bg-brand-primary text-brand-cream'
                            : 'border-gray-200 bg-white text-brand-primary/60 hover:border-brand-primary/40'
                        }`}
                      >
                        {vt.name}
                        {selected && (
                          <span className="ml-1.5 text-xs opacity-70">
                            ({vt.values.slice(0, 2).join(', ')}{vt.values.length > 2 ? '…' : ''})
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>

                {selectedTypes.length > 0 && (
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={generateMatrix}
                      className="w-full font-brand text-sm bg-brand-cream text-brand-primary border-2 border-dashed border-brand-primary/30 px-4 py-3 rounded-xl hover:bg-brand-primary/5 hover:border-brand-primary/60 transition-all inline-flex items-center justify-center gap-2"
                    >
                      <Icon name="refresh" size={15} /> <T>Generar combinaciones automáticamente</T>
                      <span className="ml-2 text-xs text-brand-primary/40">
                        ({selectedTypes.reduce((acc, t) => acc * t.values.length, 1)} combinaciones)
                      </span>
                    </button>
                    <p className="font-brand text-xs text-brand-primary/30 mt-1.5 text-center">
                      <T>Genera todas las combinaciones posibles. Puedes ajustar precio y stock individualmente.</T>
                    </p>
                  </div>
                )}
              </>
            )}
          </section>

          {/* Imágenes */}
          <section className="bg-white rounded-2xl p-6 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-brand font-semibold text-brand-primary">
                <T>Imágenes</T>
                <span className="ml-2 text-xs text-brand-primary/40 font-normal"><T>Arrastra para reordenar · la primera es la principal</T></span>
              </h2>
              {form.images.length < 4 && (
                <button
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, images: [...f.images, ''] }))}
                  className="font-brand text-xs text-brand-primary border border-brand-primary/20 px-3 py-1.5 rounded-lg hover:bg-brand-cream transition-colors"
                >
                  <T>+ Agregar imagen</T>
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-4">
              {form.images.map((url, idx) => (
                <div
                  key={idx}
                  {...imgDnd.dropProps(idx)}
                  className={`relative rounded-xl transition-all ${
                    imgDnd.dragIdx === idx ? 'opacity-40' : ''
                  } ${imgDnd.overIdx === idx && imgDnd.dragIdx !== null && imgDnd.dragIdx !== idx ? 'ring-2 ring-indigo-400 ring-offset-2' : ''}`}
                >
                  {/* Handle de arrastre (HU-126) */}
                  <div
                    {...imgDnd.handleProps(idx)}
                    className="absolute top-1 left-1 z-10 cursor-grab active:cursor-grabbing rounded-md bg-white/85 p-1 text-slate-400 hover:text-slate-700 shadow-sm"
                    title={tx("Arrastra para reordenar")}
                    aria-label={tx("Arrastrar imagen para reordenar")}
                  ><Icon name="grid" size={14} /></div>
                  {idx === 0 && (
                    <span className="absolute bottom-1 left-1 z-10 rounded-full bg-brand-primary/90 text-brand-cream text-[10px] font-medium px-2 py-0.5">
                      <T>Principal</T>
                    </span>
                  )}
                  <ImageUpload
                    value={url}
                    onChange={(newUrl) => setForm((f) => {
                      const imgs = [...f.images]
                      imgs[idx] = newUrl
                      return { ...f, images: imgs }
                    })}
                    onUploadStateChange={handleUploadStateChange}
                    bucket="products"
                    label={idx === 0 ? tx("Imagen principal") : `Imagen ${idx + 1}`}
                    sizeClass="aspect-square"
                  />
                  {idx > 0 && (
                    <button
                      type="button"
                      onClick={() => setForm((f) => ({ ...f, images: f.images.filter((_, i) => i !== idx) }))}
                      className="absolute top-6 right-1 font-brand text-xs text-red-400 hover:text-red-600"
                      title={tx("Quitar imagen")} aria-label={tx("Quitar imagen")}
                    >
                      <Icon name="close" size={14} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* Variantes */}
          <section className="bg-white rounded-2xl p-6 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-brand font-semibold text-brand-primary">
                  {selectedTypes.length > 0 ? tx("Variantes") : tx("Precio e inventario")}
                  <span className="ml-2 text-xs text-brand-primary/40 font-normal">({visibleVariants.length})</span>
                </h2>
                <p className="font-brand text-xs text-brand-primary/40 mt-0.5">
                  {selectedTypes.length > 0
                    ? tx("Define precio, stock e imagen para cada combinación.")
                    : tx("Este producto se vende sin variaciones. Define su precio y stock.")}
                </p>
              </div>
              {selectedTypes.length > 0 && (
                <button
                  type="button"
                  onClick={addManualVariant}
                  className="font-brand text-xs text-brand-primary border border-brand-primary/20 px-3 py-1.5 rounded-lg hover:bg-brand-cream transition-colors shrink-0"
                >
                  <T>+ Agregar variante</T>
                </button>
              )}
            </div>

            {visibleVariants.length === 0 ? (
              <p className="font-brand text-sm text-brand-primary/30 text-center py-6">
                <T>Usa "Generar combinaciones" o agrega una variante manualmente.</T>
              </p>
            ) : (
              <div className="space-y-3">
                {form.variants.map((variant, idx) => {
                  if (variant._delete) return null

                  return (
                    <div key={idx} className="border border-gray-100 rounded-xl p-4 space-y-4">
                      {/* Identidad de la variante + activa/eliminar */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex-1 min-w-0">
                          {selectedTypes.length > 0 ? (
                            <div className="flex flex-wrap gap-3">
                              {selectedTypes.map((t) => (
                                <div key={t.id}>
                                  <label className="font-brand text-[10px] text-brand-primary/50 block mb-1">{t.name}</label>
                                  <select
                                    value={variant.attributes[t.name] ?? ''}
                                    onChange={(e) => setVariantAttr(idx, t.name, e.target.value)}
                                    className="border border-gray-200 rounded-lg px-2 py-1.5 font-brand text-xs text-brand-primary bg-white focus:outline-none focus:border-brand-primary"
                                  >
                                    <option value="">Elegir {t.name.toLowerCase()}…</option>
                                    {t.values.map((val) => <option key={val} value={val}>{val}</option>)}
                                  </select>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <span className="font-brand text-sm font-semibold text-brand-primary"><T>Variante única</T></span>
                          )}
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <label className="flex items-center gap-1.5 cursor-pointer" title={tx("Si se desactiva, esta variante no se puede comprar")}>
                            <input
                              type="checkbox"
                              checked={variant.active}
                              onChange={(e) => updateVariant(idx, 'active', e.target.checked)}
                              className="w-3.5 h-3.5 accent-brand-primary"
                            />
                            <span className="font-brand text-xs text-brand-primary/50"><T>A la venta</T></span>
                          </label>
                          {visibleVariants.length > 1 && (
                            <button
                              type="button"
                              onClick={() => removeVariant(idx)}
                              className="font-brand text-xs text-red-400 hover:text-red-600 transition-colors"
                              title={tx("Eliminar variante")} aria-label={tx("Eliminar variante")}
                            >
                              <Icon name="trash" size={14} />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Campos etiquetados */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        {/* Precio */}
                        <div>
                          <label className="font-brand text-[10px] text-brand-primary/50 block mb-1"><T>Precio de venta *</T></label>
                          <div className="relative">
                            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 font-brand text-xs text-brand-primary/30">$</span>
                            <input
                              type="number"
                              required
                              min={0}
                              value={variant.price}
                              onChange={(e) => updateVariant(idx, 'price', e.target.value)}
                              className="w-full pl-6 pr-2 py-1.5 border border-gray-200 rounded-lg font-brand text-xs text-brand-primary focus:outline-none focus:border-brand-primary"
                              placeholder="0"
                            />
                          </div>
                          {variant.price && Number(variant.price) > 0 && (
                            <p className="font-brand text-[10px] text-brand-primary/30 mt-0.5">${fmt(variant.price)}</p>
                          )}
                        </div>

                        {/* HU-261 · Precio antes (oferta) */}
                        <div>
                          <label className="font-brand text-[10px] text-brand-primary/50 block mb-1"><T>Precio normal (opcional)</T></label>
                          <div className="relative">
                            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 font-brand text-xs text-brand-primary/30">$</span>
                            <input
                              type="number"
                              min={0}
                              value={variant.compare_at_price}
                              onChange={(e) => updateVariant(idx, 'compare_at_price', e.target.value)}
                              className="w-full pl-6 pr-2 py-1.5 border border-gray-200 rounded-lg font-brand text-xs text-brand-primary/60 focus:outline-none focus:border-brand-primary"
                              placeholder="0"
                              title={tx("Precio antes del descuento. Se muestra tachado si es mayor al de venta.")}
                            />
                          </div>
                        </div>

                        {/* Stock */}
                        <div>
                          <label className="font-brand text-[10px] text-brand-primary/50 block mb-1"><T>Stock (unidades)</T></label>
                          <input
                            type="number"
                            min={0}
                            value={variant.stock}
                            onChange={(e) => updateVariant(idx, 'stock', e.target.value)}
                            className="w-full border border-gray-200 rounded-lg px-2 py-1.5 font-brand text-xs text-brand-primary focus:outline-none focus:border-brand-primary"
                            placeholder="0"
                          />
                        </div>

                        {/* SKU */}
                        <div>
                          <label className="font-brand text-[10px] text-brand-primary/50 block mb-1"><T>SKU (código interno)</T></label>
                          <input
                            type="text"
                            value={variant.sku}
                            onChange={(e) => updateVariant(idx, 'sku', e.target.value)}
                            placeholder={tx("Opcional")}
                            className="w-full border border-gray-200 rounded-lg px-2 py-1.5 font-brand text-xs text-brand-primary focus:outline-none focus:border-brand-primary"
                          />
                        </div>
                      </div>

                      {/* HU-262 · Imagen propia de la variante (solo con tipos) */}
                      {selectedTypes.length > 0 && (
                        <div>
                          <label className="font-brand text-[10px] text-brand-primary/50 block mb-1"><T>Imagen de la variante (opcional)</T></label>
                          <div className="max-w-[12rem]">
                            <ImageUpload
                              value={variant.image_url}
                              onChange={(url) => updateVariant(idx, 'image_url', url)}
                              onUploadStateChange={handleUploadStateChange}
                              bucket="products"
                              label=""
                              sizeClass="h-28"
                            />
                          </div>
                          <p className="font-brand text-[10px] text-brand-primary/30 mt-1">
                            <T>Se muestra al elegir esta variante (p. ej. su color).</T>
                          </p>
                        </div>
                      )}

                      {/* HU-511 · trazabilidad (solo si la base ya tiene el campo) */}
                      {variant.tracking !== undefined && (
                        <label className="font-brand text-[10px] text-brand-primary/40 block"><T>Trazabilidad en la caja</T>
                          <select className="ml-1 border border-gray-200 rounded-lg px-2 py-1 font-brand text-xs text-brand-primary" value={variant.tracking} onChange={(e) => updateVariant(idx, 'tracking', e.target.value)}>
                            <option value="none">{tx('Ninguna')}</option><option value="serial">{tx('Serial por unidad (garantías)')}</option><option value="lot">{tx('Lote y vencimiento')}</option>
                          </select>
                        </label>
                      )}
                      {/* HU-510 · venta por peso o granel en la caja */}
                      <div className="flex flex-wrap items-end gap-3">
                        <label className="flex items-center gap-2 font-brand text-[11px] text-brand-primary/70">
                          <input type="checkbox" checked={!!variant.sold_by_weight} onChange={(e) => { updateVariant(idx, 'sold_by_weight', e.target.checked); if (e.target.checked && !variant.weight_unit) updateVariant(idx, 'weight_unit', 'kg') }} />
                          <T>Se vende por peso en la caja</T>
                        </label>
                        {variant.sold_by_weight && (
                          <>
                            <label className="font-brand text-[10px] text-brand-primary/40"><T>Precio por</T>
                              <select className="ml-1 border border-gray-200 rounded-lg px-2 py-1 font-brand text-xs text-brand-primary" value={variant.weight_unit ?? 'kg'} onChange={(e) => updateVariant(idx, 'weight_unit', e.target.value)}>
                                <option value="kg">kg</option><option value="g">g</option><option value="lb">lb</option>
                              </select>
                            </label>
                            <label className="font-brand text-[10px] text-brand-primary/40"><T>PLU de báscula</T>
                              <input className="ml-1 w-24 border border-gray-200 rounded-lg px-2 py-1 font-brand text-xs text-brand-primary" inputMode="numeric" maxLength={6} placeholder="00123" value={variant.scale_plu ?? ''} onChange={(e) => updateVariant(idx, 'scale_plu', e.target.value.replace(/\D/g, ''))} />
                            </label>
                          </>
                        )}
                      </div>
                      {/* Dimensiones de envío (colapsables) */}
                      <div className="pt-1 border-t border-gray-100">
                        <button
                          type="button"
                          onClick={() => setShowDims((v) => !v)}
                          className="font-brand text-[11px] text-brand-primary/50 hover:text-brand-primary transition-colors"
                        >
                          {showDims ? '− Ocultar' : tx("+ Mostrar")} <T>dimensiones de envío</T>
                        </button>
                        {showDims && (
                          <div className="mt-2">
                            <p className="font-brand text-[10px] text-brand-primary/30 mb-2">
                              <T>Peso y medidas del paquete. Se usan para calcular el costo de envío.</T>
                            </p>
                            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                              {[
                                { field: 'weight_kg', label: 'Peso (kg)', placeholder: 'Ej. 0.5' },
                                { field: 'length_cm', label: 'Largo (cm)', placeholder: 'Ej. 20' },
                                { field: 'width_cm',  label: 'Ancho (cm)', placeholder: 'Ej. 15' },
                                { field: 'height_cm', label: 'Alto (cm)',  placeholder: 'Ej. 8' },
                              ].map(({ field, label, placeholder }) => (
                                <div key={field}>
                                  <label className="font-brand text-[10px] text-brand-primary/40 block mb-1">{label}</label>
                                  <input
                                    type="number"
                                    min={0}
                                    step="0.01"
                                    value={(variant as any)[field]}
                                    onChange={(e) => updateVariant(idx, field as keyof Variant, e.target.value)}
                                    className="w-full border border-gray-200 rounded-lg px-2 py-1.5 font-brand text-xs text-brand-primary focus:outline-none focus:border-brand-primary"
                                    placeholder={placeholder}
                                  />
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </section>

          {/* SEO */}
          <section className="bg-white rounded-2xl p-6 shadow-sm space-y-4">
            <h2 className="font-brand font-semibold text-brand-primary"><T>SEO</T></h2>
            <div>
              <label className="font-brand text-xs text-brand-primary/50 block mb-1"><T>Título SEO</T></label>
              <input
                type="text"
                value={form.seo_title}
                onChange={(e) => setForm((f) => ({ ...f, seo_title: e.target.value }))}
                className="w-full border border-gray-200 rounded-xl px-4 py-2.5 font-brand text-sm text-brand-primary focus:outline-none focus:border-brand-primary"
                placeholder={form.name || 'Título para Google'}
                maxLength={60}
              />
              <p className="font-brand text-xs text-brand-primary/30 mt-1">{form.seo_title.length}/60</p>
            </div>
            <div>
              <label className="font-brand text-xs text-brand-primary/50 block mb-1"><T>Meta descripción</T></label>
              <textarea
                rows={2}
                value={form.seo_desc}
                onChange={(e) => setForm((f) => ({ ...f, seo_desc: e.target.value }))}
                className="w-full border border-gray-200 rounded-xl px-4 py-2.5 font-brand text-sm text-brand-primary focus:outline-none focus:border-brand-primary resize-none"
                placeholder={tx("Descripción corta para motores de búsqueda...")}
                maxLength={160}
              />
              <p className="font-brand text-xs text-brand-primary/30 mt-1">{form.seo_desc.length}/160</p>
            </div>
          </section>
        </div>

        {/* ── Columna lateral ── */}
        <div className="space-y-6">
          <section className="bg-white rounded-2xl p-6 shadow-sm space-y-4">
            <h2 className="font-brand font-semibold text-brand-primary"><T>Publicación</T></h2>

            <div>
              <label className="font-brand text-xs text-brand-primary/50 block mb-1"><T>Categoría</T></label>
              <select
                value={form.category_id}
                onChange={(e) => setForm((f) => ({ ...f, category_id: e.target.value }))}
                className="w-full border border-gray-200 rounded-xl px-4 py-2.5 font-brand text-sm text-brand-primary focus:outline-none focus:border-brand-primary"
              >
                <option value="">Sin categoría</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>

            {taxClasses.length > 0 && (
              <div>
                <label htmlFor="pf-tax-class" className="font-brand text-xs text-brand-primary/50 block mb-1"><T>Clase de impuesto</T></label>
                <select id="pf-tax-class" value={form.tax_class_id} onChange={(e) => setForm((f) => ({ ...f, tax_class_id: e.target.value }))}
                  className="w-full border border-gray-200 rounded-xl px-4 py-2.5 font-brand text-sm text-brand-primary focus:outline-none focus:border-brand-primary">
                  <option value="">{tx('Por defecto')}{taxClasses.find((c) => c.is_default) ? ` (${taxClasses.find((c) => c.is_default)!.name})` : ''}</option>
                  {taxClasses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
            )}

            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={form.active}
                onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))}
                className="w-4 h-4 accent-brand-primary"
              />
              <span className="font-brand text-sm text-brand-primary"><T>Producto activo</T></span>
            </label>

            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={form.featured}
                onChange={(e) => setForm((f) => ({ ...f, featured: e.target.checked }))}
                className="w-4 h-4 accent-brand-primary"
              />
              <span className="font-brand text-sm text-brand-primary"><T>Destacar en home</T></span>
            </label>

            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={form.allow_backorder}
                onChange={(e) => setForm((f) => ({ ...f, allow_backorder: e.target.checked }))}
                className="w-4 h-4 mt-0.5 accent-brand-primary"
              />
              <span>
                <span className="font-brand text-sm text-brand-primary block"><T>Permitir vender sin stock (bajo pedido)</T></span>
                <span className="font-brand text-xs text-brand-primary/50">Si se activa, se puede comprar aunque no haya existencias; el stock puede quedar negativo.</span>
              </span>
            </label>
          </section>

          {/* Resumen de tipos elegidos */}
          {selectedTypes.length > 0 && (
            <section className="bg-brand-cream/50 rounded-2xl p-5 space-y-3">
              <h3 className="font-brand text-xs font-semibold text-brand-primary"><T>Tipos seleccionados</T></h3>
              {selectedTypes.map((t) => (
                <div key={t.id} className="space-y-1">
                  <p className="font-brand text-xs text-brand-primary font-semibold">{t.name}</p>
                  <div className="flex flex-wrap gap-1">
                    {t.values.map((v) => (
                      <span key={v} className="font-brand text-[11px] bg-white text-brand-primary/70 border border-brand-primary/10 px-2 py-0.5 rounded-full">
                        {v}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
              <p className="font-brand text-[11px] text-brand-primary/40">
                <T>Total:</T> {selectedTypes.reduce((acc, t) => acc * t.values.length, 1)} <T>combinaciones posibles</T>
              </p>
            </section>
          )}
        </div>
      </div>
    </form>
  )
}
