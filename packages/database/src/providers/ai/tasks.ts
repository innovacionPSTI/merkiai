/**
 * Definición de tareas de IA (instrucciones + contrato de salida). Las rutas de
 * la app y el endpoint de pruebas de integridad (HU-476) usan EXACTAMENTE estas
 * definiciones, para que lo que se prueba sea lo que corre en producción.
 */
import type { AITaskInput } from './pipeline'
import type { OutputSpec } from './output'
import { blockOutputSpec, validateBlockOutput } from './blocks'
import { getBlockSchema } from '../../blocks/schema'
import type { PurchasePatterns } from '../../queries/purchase-patterns'

// ── CU-IA-01 · Textos de producto (IA-01 / HU-223) ────────────────────────────

export const PRODUCT_COPY_SPEC: OutputSpec = {
  description: { type: 'string', description: 'Descripción del producto para la ficha, 2 a 4 párrafos cortos, en el idioma pedido.', maxLength: 1500, minLength: 40, required: true },
  seo_title: { type: 'string', description: 'Título para buscadores, máximo 60 caracteres.', maxLength: 70, required: true },
  meta_description: { type: 'string', description: 'Meta descripción para buscadores, máximo 155 caracteres.', maxLength: 170, required: true },
}

export interface ProductCopyParams {
  /** Datos del producto (nombre, categoría, atributos) tal como los tiene la tienda. */
  attributes: string
  /** Tono de la marca (opcional, lo define el comerciante). */
  tone?: string
  /** Idioma de salida (BCP 47), p. ej. es-CO, en-US. */
  locale: string
  storeName?: string
}

export interface ProductCopy { description: string; seo_title: string; meta_description: string }

export function productCopyTask(p: ProductCopyParams): AITaskInput<ProductCopy> {
  return {
    task: 'product_copy',
    instructions: [
      `Tarea: redactar textos de venta para la ficha de un producto de la tienda${p.storeName ? ` «${p.storeName.slice(0, 80)}»` : ''}.`,
      `Idioma de salida: ${p.locale}.`,
      'Usa SOLO los datos del producto entregados. No inventes características, materiales, medidas, certificaciones, precios, descuentos ni tiempos de envío.',
      'Si los datos son insuficientes, escribe una descripción breve y neutral con lo que hay.',
      'No incluyas enlaces, HTML, emojis ni datos de contacto.',
      p.tone ? 'Ajusta el estilo al tono de marca indicado en los datos.' : 'Usa un tono claro y profesional.',
    ].join('\n'),
    data: [
      { label: 'producto', text: p.attributes.slice(0, 6000) },
      ...(p.tone ? [{ label: 'tono_de_marca', text: p.tone.slice(0, 300) }] : []),
    ],
    output: { name: 'product_copy', description: 'Textos de la ficha del producto', spec: PRODUCT_COPY_SPEC },
  }
}

/** Tonos permitidos (lista cerrada: el comerciante elige, no escribe texto libre que llegue como instrucción). */
export const PRODUCT_COPY_TONES = {
  profesional: 'Profesional y claro',
  cercano: 'Cercano y amable, tuteando al cliente',
  premium: 'Elegante y premium, sin exageraciones',
  divertido: 'Divertido y juvenil, con frases cortas',
} as const
export type ProductCopyTone = keyof typeof PRODUCT_COPY_TONES

export interface ProductFacts {
  name: string
  category?: string
  /** Opciones de variante, p. ej. { Color: ['Rojo','Azul'], Talla: ['S','M'] }. */
  options?: Record<string, string[]>
  /** Notas o descripción actual que escribió el comerciante. */
  notes?: string
}

const clip = (s: unknown, n: number) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, n) : '')

/** Arma el bloque «producto» (dato NO confiable) a partir de los campos del formulario, acotado. */
export function buildProductAttributes(f: ProductFacts): string {
  const lines = [`Nombre: ${clip(f.name, 200)}`]
  const cat = clip(f.category, 120)
  if (cat) lines.push(`Categoría: ${cat}`)
  for (const [k, vals] of Object.entries(f.options ?? {}).slice(0, 8)) {
    const vs = (Array.isArray(vals) ? vals : []).map((v) => clip(v, 60)).filter(Boolean).slice(0, 20)
    if (clip(k, 60) && vs.length) lines.push(`${clip(k, 60)}: ${vs.join(', ')}`)
  }
  const notes = typeof f.notes === 'string' ? f.notes.trim().slice(0, 3000) : ''
  if (notes) lines.push(`Notas del comerciante: ${notes}`)
  return lines.join('\n')
}

/** Recorta en límite de palabra (sin cortar a media palabra) y sin puntuación colgante. */
export function clampAtWord(text: string, max: number): string {
  const t = text.trim()
  if (t.length <= max) return t
  const cut = t.slice(0, max + 1)
  const sp = cut.lastIndexOf(' ')
  return (sp > max * 0.6 ? cut.slice(0, sp) : t.slice(0, max)).replace(/[\s,;:–—-]+$/, '')
}

/** Ajusta la sugerencia a los límites del formulario (título SEO 60, meta 160). */
export function fitProductCopy(c: ProductCopy, limits = { seoTitle: 60, metaDescription: 160 }): ProductCopy {
  return {
    description: c.description.trim(),
    seo_title: clampAtWord(c.seo_title, limits.seoTitle),
    meta_description: clampAtWord(c.meta_description, limits.metaDescription),
  }
}

// ── CU-IA-02 · Textos de un bloque del Constructor (HU-223) ──────────────────


export interface BlockCopyParams {
  sectionType: string
  /** Qué quiere comunicar el comerciante en este bloque (dato no confiable). */
  brief: string
  /** Textos actuales del bloque (para mejorar en vez de inventar desde cero). */
  current?: Record<string, unknown>
  tone?: string
  locale: string
  storeName?: string
  /** Nombre de la página donde está el bloque. */
  pageLabel?: string
}

/** null si el bloque no existe o no tiene campos de texto. */
export function blockCopyTask(p: BlockCopyParams): AITaskInput<Record<string, string>> | null {
  const schema = getBlockSchema(p.sectionType)
  const spec = blockOutputSpec(p.sectionType, { textOnly: true })
  if (!schema || !spec || Object.keys(spec).length === 0) return null
  const current = Object.entries(p.current ?? {})
    .filter(([k, v]) => k in spec && typeof v === 'string' && v.trim())
    .map(([k, v]) => `${k}: ${String(v).slice(0, 600)}`)
    .join('\n')
  return {
    task: 'block_copy',
    instructions: [
      `Tarea: redactar los textos de un bloque «${schema.label}» (${schema.description}) del sitio de la tienda${p.storeName ? ` «${p.storeName.slice(0, 80)}»` : ''}${p.pageLabel ? `, página «${p.pageLabel.slice(0, 60)}»` : ''}.`,
      `Idioma de salida: ${p.locale}.`,
      'Escribe solo los campos del contrato, breves y claros para la web. No inventes datos concretos (precios, cifras, direcciones, teléfonos, fechas, premios, certificaciones) que no estén en el encargo.',
      'No incluyas enlaces, HTML, emojis ni datos de contacto.',
      p.tone ? 'Ajusta el estilo al tono de marca indicado en los datos.' : 'Usa un tono claro y profesional.',
    ].join('\n'),
    data: [
      { label: 'encargo', text: p.brief.slice(0, 2000) },
      ...(current ? [{ label: 'textos_actuales', text: current }] : []),
      ...(p.tone ? [{ label: 'tono_de_marca', text: p.tone.slice(0, 300) }] : []),
    ],
    output: { name: 'block_copy', description: `Textos del bloque ${schema.label}`, spec },
    validate: (raw) => validateBlockOutput(p.sectionType, raw, { textOnly: true }) as never,
  }
}

// ── CU-IA-08 · Resumen accionable de patrones de compra (HU-142 AC-2) ────────


export const INSIGHTS_SPEC: OutputSpec = {
  headline: { type: 'string', description: 'Conclusión principal en una frase.', maxLength: 200, required: true },
  findings: { type: 'string_list', description: 'Hallazgos (máx. 5), cada uno citando las cifras de los datos.', maxItems: 5, itemMaxLength: 260, required: true },
  actions: { type: 'string_list', description: 'Acciones recomendadas (máx. 5), concretas y ligadas a un hallazgo.', maxItems: 5, itemMaxLength: 260, required: true },
}

export interface InsightsSummary { headline: string; findings: string[]; actions: string[] }

const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']

/** Datos agregados compactos para el modelo (sin clientes). PURO. */
export function patternsDigest(p: PurchasePatterns): string {
  return JSON.stringify({
    periodo_dias: p.days, pedidos: p.orders,
    comprados_juntos: p.coPurchases.slice(0, 10).map((c) => ({ a: c.nameA, b: c.nameB, pedidos: c.orders, confianza: c.confidenceAB, lift: c.lift })),
    embudo: p.funnel.slice(0, 10).map((f) => ({ producto: f.name, vistas: f.views, carrito: f.carts, compras: f.purchases, vista_a_carrito: f.viewToCart, carrito_a_compra: f.cartToPurchase })),
    pedidos_por_dia: Object.fromEntries(p.byWeekday.map((n, i) => [WEEKDAYS[i], n])),
    horas_pico_utc: p.byHour.map((n, h) => ({ h, n })).sort((a, b) => b.n - a.n).slice(0, 3).map((x) => x.h),
    semanas: p.weekly.slice(-8),
    abandono_carrito: { sesiones_con_carrito: p.cartSessions, abandonadas: p.abandonedSessions, tasa: p.abandonmentRate },
  })
}

export function insightsTask(p: { patterns: PurchasePatterns; locale: string; storeName?: string }): AITaskInput<InsightsSummary> {
  return {
    task: 'insights',
    instructions: [
      `Tarea: resumir los patrones de compra de la tienda${p.storeName ? ` «${p.storeName.slice(0, 80)}»` : ''} para su dueño, en ${p.locale}.`,
      'Usa SOLO las cifras de los datos; no inventes números, causas ni tendencias que no se vean. Si los datos son pocos, dilo.',
      'Las horas están en UTC. Sé breve y concreto: hallazgos con su cifra y acciones prácticas (combos, promociones, horarios, ajustes de fichas con mucha vista y poca compra).',
    ].join('\n'),
    data: [{ label: 'patrones', text: patternsDigest(p.patterns), pii: 'keep' }],
    output: { name: 'insights', description: 'Resumen accionable de patrones de compra', spec: INSIGHTS_SPEC },
  }
}
