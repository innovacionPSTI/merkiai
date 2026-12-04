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
