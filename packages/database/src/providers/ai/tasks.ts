/**
 * Definición de tareas de IA (instrucciones + contrato de salida). Las rutas de
 * la app y el endpoint de pruebas de integridad (HU-476) usan EXACTAMENTE estas
 * definiciones, para que lo que se prueba sea lo que corre en producción.
 */
import type { AITaskInput } from './pipeline'
import type { OutputSpec } from './output'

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
