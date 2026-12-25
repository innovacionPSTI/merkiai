/**
 * E14 · HU-199 F2 · Contexto de traza W3C (`traceparent`, https://www.w3.org/TR/trace-context/).
 * Compatible con OpenTelemetry: cualquier colector/APM que entienda W3C une las
 * trazas de web, panel y consola. Puro y apto para el edge (solo Web Crypto).
 *
 *   traceparent: 00-<trace-id 32 hex>-<parent-id 16 hex>-<flags 2 hex>
 */
export const TRACEPARENT_HEADER = 'traceparent'
const RE = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/

export interface TraceContext { traceId: string; spanId: string; parentSpanId: string | null; sampled: boolean }

const hex = (bytes: number, rand: (n: number) => Uint8Array) => Array.from(rand(bytes), (b) => b.toString(16).padStart(2, '0')).join('')
const defaultRand = (n: number) => crypto.getRandomValues(new Uint8Array(n))
const allZero = (s: string) => /^0+$/.test(s)

/** Lee un `traceparent`; null si no es válido (ids en cero incluidos). PURA. */
export function parseTraceparent(v: string | null | undefined): { traceId: string; spanId: string; sampled: boolean } | null {
  const m = RE.exec(String(v ?? '').trim().toLowerCase())
  if (!m || allZero(m[1]) || allZero(m[2])) return null
  return { traceId: m[1], spanId: m[2], sampled: (parseInt(m[3], 16) & 1) === 1 }
}

export function formatTraceparent(c: { traceId: string; spanId: string; sampled?: boolean }): string {
  return `00-${c.traceId}-${c.spanId}-${c.sampled === false ? '00' : '01'}`
}

/**
 * Continúa la traza que trae la solicitud (nuevo span hijo) o abre una nueva.
 * `rand` es inyectable para pruebas.
 */
export function continueTrace(incoming: string | null | undefined, rand: (n: number) => Uint8Array = defaultRand): TraceContext {
  const parent = parseTraceparent(incoming)
  return parent
    ? { traceId: parent.traceId, spanId: hex(8, rand), parentSpanId: parent.spanId, sampled: parent.sampled }
    : { traceId: hex(16, rand), spanId: hex(8, rand), parentSpanId: null, sampled: true }
}

/** Span hijo del contexto dado (para llamadas salientes). */
export function childTrace(parent: { traceId: string; spanId: string; sampled?: boolean }, rand: (n: number) => Uint8Array = defaultRand): TraceContext {
  return { traceId: parent.traceId, spanId: hex(8, rand), parentSpanId: parent.spanId, sampled: parent.sampled !== false }
}
