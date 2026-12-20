/**
 * HU-195 AC-2 · Contratos en los bordes de un dominio.
 *
 * Validador mínimo con la misma forma de uso que zod (`c.object({...}).safeParse(x)`)
 * para no sumar dependencias al paquete de dominio. Cubre lo que cruzan los
 * dominios hoy: objetos planos, textos, números, booleanos, enumeraciones,
 * listas y campos opcionales/nulos. Las claves desconocidas se conservan
 * (los productores pueden añadir campos sin romper a los consumidores).
 */

export interface ParseResult<T> { success: boolean; data?: T; error?: string }

export interface Schema<T> {
  safeParse(v: unknown, path?: string): ParseResult<T>
  parse(v: unknown): T
  optional(): Schema<T | undefined>
  nullable(): Schema<T | null>
}

export type Infer<S> = S extends Schema<infer T> ? T : never

function make<T>(check: (v: unknown, path: string) => ParseResult<T>): Schema<T> {
  const s: Schema<T> = {
    safeParse: (v, path = '') => check(v, path),
    parse(v) {
      const r = check(v, '')
      if (!r.success) throw new Error(`Contrato inválido: ${r.error}`)
      return r.data as T
    },
    optional: () => make<T | undefined>((v, p) => (v === undefined ? { success: true, data: undefined } : check(v, p))),
    nullable: () => make<T | null>((v, p) => (v === null ? { success: true, data: null } : check(v, p))),
  }
  return s
}

const fail = (path: string, msg: string): ParseResult<never> => ({ success: false, error: `${path || 'valor'}: ${msg}` })

export const c = {
  string: (opts: { min?: number; max?: number } = {}) => make<string>((v, p) => {
    if (typeof v !== 'string') return fail(p, 'se esperaba texto')
    if (opts.min != null && v.length < opts.min) return fail(p, `mínimo ${opts.min} caracteres`)
    if (opts.max != null && v.length > opts.max) return fail(p, `máximo ${opts.max} caracteres`)
    return { success: true, data: v }
  }),
  number: (opts: { int?: boolean; min?: number } = {}) => make<number>((v, p) => {
    const n = typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v)) ? Number(v) : v
    if (typeof n !== 'number' || !Number.isFinite(n)) return fail(p, 'se esperaba un número')
    if (opts.int && !Number.isInteger(n)) return fail(p, 'se esperaba un entero')
    if (opts.min != null && n < opts.min) return fail(p, `mínimo ${opts.min}`)
    return { success: true, data: n }
  }),
  boolean: () => make<boolean>((v, p) => (typeof v === 'boolean' ? { success: true, data: v } : fail(p, 'se esperaba verdadero/falso'))),
  enum: <const E extends readonly string[]>(values: E) => make<E[number]>((v, p) =>
    typeof v === 'string' && (values as readonly string[]).includes(v) ? { success: true, data: v as E[number] } : fail(p, `debe ser uno de: ${values.join(', ')}`)),
  array: <T>(item: Schema<T>) => make<T[]>((v, p) => {
    if (!Array.isArray(v)) return fail(p, 'se esperaba una lista')
    const out: T[] = []
    for (let i = 0; i < v.length; i++) {
      const r = item.safeParse(v[i], `${p}[${i}]`)
      if (!r.success) return { success: false, error: r.error }
      out.push(r.data as T)
    }
    return { success: true, data: out }
  }),
  object: <S extends Record<string, Schema<unknown>>>(shape: S) => make<{ [K in keyof S]: Infer<S[K]> } & Record<string, unknown>>((v, p) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return fail(p, 'se esperaba un objeto')
    const src = v as Record<string, unknown>
    const out: Record<string, unknown> = { ...src }
    for (const [k, s] of Object.entries(shape)) {
      const r = s.safeParse(src[k], p ? `${p}.${k}` : k)
      if (!r.success) return { success: false, error: r.error }
      if (r.data !== undefined) out[k] = r.data
    }
    return { success: true, data: out as { [K in keyof S]: Infer<S[K]> } & Record<string, unknown> }
  }),
}
