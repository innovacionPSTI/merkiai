/**
 * HU-222 · Contrato de salida de la IA para bloques del Constructor, derivado de
 * `blockSchemas` (misma fuente que el render, el editor y la validación del CMS).
 *
 * La IA solo puede proponer CONTENIDO: textos, enlaces internos/https, opciones
 * de listas, números y booleanos. Nunca imágenes, colores ni íconos libres (esos
 * los elige el comerciante o el tema). Tipo de bloque desconocido → rechazado.
 */
import { getBlockSchema, type BlockField } from '../../blocks/schema'
import { validateOutput, type OutputField, type OutputResult, type OutputSpec } from './output'

const MAX_LEN: Partial<Record<BlockField['type'], number>> = { text: 160, textarea: 600, richtext: 2000 }

function fieldToOutput(f: BlockField): OutputField | null {
  const description = f.help ? `${f.label}. ${f.help}` : f.label
  switch (f.type) {
    case 'text':
    case 'textarea':
    case 'richtext':
      return { type: 'string', description, maxLength: MAX_LEN[f.type]!, required: !!f.required }
    case 'url':
      return { type: 'url', description, required: !!f.required }
    case 'select': {
      const values = (f.options ?? []).map((o) => o.value)
      return values.length ? { type: 'string', description, maxLength: 80, enum: values, required: !!f.required } : null
    }
    case 'number':
      return { type: 'number', description, required: !!f.required }
    case 'boolean':
      return { type: 'boolean', description, required: !!f.required }
    default: // image | icon | color → fuera del alcance de la IA
      return null
  }
}

export interface BlockSpecOptions {
  /**
   * HU-223 · solo textos (sin enlaces, listas de opciones, números ni booleanos):
   * la IA redacta; el comerciante conserva enlaces y ajustes.
   */
  textOnly?: boolean
}

/** Especificación de salida para un tipo de bloque (null si el tipo no existe). */
export function blockOutputSpec(type: string, opts: BlockSpecOptions = {}): OutputSpec | null {
  const schema = getBlockSchema(type)
  if (!schema) return null
  const spec: OutputSpec = {}
  for (const [key, f] of Object.entries(schema.fields)) {
    if (opts.textOnly && !['text', 'textarea', 'richtext'].includes(f.type)) continue
    const o = fieldToOutput(f)
    if (o) spec[key] = opts.textOnly ? { ...o, required: false } : o
  }
  return spec
}

/** Valida (fail-closed) y sanea la propuesta de la IA para un bloque. */
export function validateBlockOutput(type: string, raw: unknown, opts: BlockSpecOptions = {}): OutputResult<Record<string, unknown>> {
  const spec = blockOutputSpec(type, opts)
  if (!spec) return { ok: false, errors: [`tipo de bloque desconocido: ${type}`] }
  return validateOutput(spec, raw)
}
