/**
 * HU-222 · Contrato de salida estructurada de la IA (fail-closed).
 *
 * Una sola definición (`OutputSpec`) produce:
 *  - el JSON Schema que se le pide al modelo (`specToJsonSchema`), y
 *  - el validador que se aplica a lo que devuelve (`validateOutput`).
 * La salida se SANEA siempre (texto plano, sin HTML/script, sin URLs peligrosas)
 * y si no cumple el contrato NO se aplica: se devuelve error.
 *
 * Sin dependencias (zod vive en el admin); el validador es pequeño y probado.
 */
import type { JsonSchemaObject } from './types'

export type OutputField =
  | { type: 'string'; description: string; required?: boolean; maxLength: number; minLength?: number; enum?: readonly string[] }
  | { type: 'url'; description: string; required?: boolean }
  | { type: 'number'; description: string; required?: boolean; min?: number; max?: number; integer?: boolean }
  | { type: 'boolean'; description: string; required?: boolean }
  | { type: 'string_list'; description: string; required?: boolean; maxItems: number; itemMaxLength: number }
  /** Lista de objetos con su propio contrato (HU-224). Anidable. */
  | { type: 'object_list'; description: string; required?: boolean; maxItems: number; item: OutputSpec }

export type OutputSpec = { [key: string]: OutputField }

export function specToJsonSchema(spec: OutputSpec): JsonSchemaObject {
  const properties: Record<string, unknown> = {}
  for (const [k, f] of Object.entries(spec)) {
    switch (f.type) {
      case 'string':
        properties[k] = { type: 'string', description: f.description, maxLength: f.maxLength, ...(f.enum ? { enum: [...f.enum] } : {}) }
        break
      case 'url':
        properties[k] = { type: 'string', description: `${f.description} (ruta que empieza con / o URL https)` }
        break
      case 'number':
        properties[k] = { type: f.integer ? 'integer' : 'number', description: f.description, ...(f.min !== undefined ? { minimum: f.min } : {}), ...(f.max !== undefined ? { maximum: f.max } : {}) }
        break
      case 'boolean':
        properties[k] = { type: 'boolean', description: f.description }
        break
      case 'string_list':
        properties[k] = { type: 'array', description: f.description, maxItems: f.maxItems, items: { type: 'string', maxLength: f.itemMaxLength } }
        break
      case 'object_list':
        properties[k] = { type: 'array', description: f.description, maxItems: f.maxItems, items: specToJsonSchema(f.item) }
        break
    }
  }
  return {
    type: 'object',
    properties,
    required: Object.entries(spec).filter(([, f]) => f.required).map(([k]) => k),
    additionalProperties: false,
  }
}

// ── Saneamiento ──────────────────────────────────────────────────────────────

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩]/g

/**
 * Texto plano seguro: sin etiquetas HTML ni pseudo-protocolos, sin caracteres de
 * control ni marcas de dirección invisibles (usadas para ocultar instrucciones).
 */
export function sanitizePlainText(s: string): string {
  return s
    .replace(/<\s*(script|style|iframe|object|embed)[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<[^>]*>/g, '')
    .replace(/\b(?:javascript|vbscript|data)\s*:/gi, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '') // imágenes markdown (exfiltración por URL)
    .replace(CONTROL, '')
    .trim()
}

/** Solo rutas relativas internas o URLs https; nunca javascript:, data:, http plano. */
export function isSafeUrl(v: string): boolean {
  if (/^\/(?!\/)[^\s<>"'`]*$/.test(v)) return true
  try {
    const u = new URL(v)
    return u.protocol === 'https:' && !u.username && !u.password
  } catch {
    return false
  }
}

export type OutputResult<T> = { ok: true; value: T; dropped: string[] } | { ok: false; errors: string[] }

/** Valida y sanea `raw` contra `spec`. Claves desconocidas se descartan y se reportan. */
export function validateOutput<T = Record<string, unknown>>(spec: OutputSpec, raw: unknown): OutputResult<T> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, errors: ['la salida no es un objeto'] }
  const src = raw as Record<string, unknown>
  const out: Record<string, unknown> = {}
  const errors: string[] = []
  const dropped = Object.keys(src).filter((k) => !(k in spec))

  for (const [k, f] of Object.entries(spec)) {
    const v = src[k]
    if (v === undefined || v === null || v === '') {
      if (f.required) errors.push(`${k}: requerido`)
      continue
    }
    switch (f.type) {
      case 'string': {
        if (typeof v !== 'string') { errors.push(`${k}: debe ser texto`); break }
        const clean = sanitizePlainText(v)
        if (f.enum && !f.enum.includes(clean)) { errors.push(`${k}: valor no permitido`); break }
        if (clean.length > f.maxLength) { errors.push(`${k}: supera ${f.maxLength} caracteres`); break }
        if (f.minLength && clean.length < f.minLength) { errors.push(`${k}: muy corto`); break }
        if (f.required && !clean) { errors.push(`${k}: requerido`); break }
        out[k] = clean
        break
      }
      case 'url':
        if (typeof v !== 'string' || !isSafeUrl(v.trim())) { errors.push(`${k}: URL no permitida`); break }
        out[k] = v.trim()
        break
      case 'number': {
        const n = typeof v === 'number' ? v : Number.NaN
        if (!Number.isFinite(n) || (f.integer && !Number.isInteger(n)) || (f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max)) {
          errors.push(`${k}: número fuera de rango`); break
        }
        out[k] = n
        break
      }
      case 'boolean':
        if (typeof v !== 'boolean') { errors.push(`${k}: debe ser verdadero/falso`); break }
        out[k] = v
        break
      case 'string_list': {
        if (!Array.isArray(v) || v.length > f.maxItems) { errors.push(`${k}: lista inválida`); break }
        const items = v.map((x) => (typeof x === 'string' ? sanitizePlainText(x) : null))
        if (items.some((x) => x === null || x.length > f.itemMaxLength)) { errors.push(`${k}: elemento inválido`); break }
        out[k] = items
        break
      }
      case 'object_list': {
        if (!Array.isArray(v) || v.length > f.maxItems) { errors.push(`${k}: lista inválida`); break }
        const list: unknown[] = []
        v.forEach((el, i) => {
          const r = validateOutput(f.item, el)
          if ('errors' in r) errors.push(...r.errors.map((e) => `${k}[${i}].${e}`))
          else { list.push(r.value); dropped.push(...r.dropped.map((d) => `${k}[${i}].${d}`)) }
        })
        out[k] = list
        break
      }
    }
  }
  return errors.length ? { ok: false, errors } : { ok: true, value: out as T, dropped }
}
