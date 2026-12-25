/**
 * E14 · HU-199 F2 · Spans compatibles con OpenTelemetry, sin SDK.
 *
 * `withSpan(nombre, atributos, fn)` abre un span hijo del contexto actual (o una
 * traza nueva), lo deja en el contexto de logs (`trace_id`/`span_id` en cada
 * `safeLog`) y, al terminar, lo envía al colector si hay uno configurado:
 *
 *   OTEL_EXPORTER_OTLP_ENDPOINT  · base del colector OTLP/HTTP (p. ej. https://otlp.example.com)
 *   OTEL_EXPORTER_OTLP_HEADERS   · cabeceras «k=v,k2=v2» (p. ej. la llave del APM)
 *   OTEL_SERVICE_NAME            · nombre del servicio (por defecto el que pase la app)
 *
 * Sin colector no hace nada más que propagar ids. El envío es best-effort: se
 * agrupa y se vacía al cerrar el span raíz (sirve en serverless); nunca rompe la
 * operación. `traceparentFromContext()` da la cabecera W3C para llamadas salientes.
 */
import { getLogContext, withLogContext } from './redact'

export interface FinishedSpan {
  traceId: string; spanId: string; parentSpanId: string | null; name: string; kind: 'server' | 'internal' | 'consumer' | 'client'
  startMs: number; endMs: number; ok: boolean; error?: string; attributes: Record<string, string | number | boolean>
}
export type SpanExporter = (spans: FinishedSpan[]) => Promise<void>

const rand = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('')
let exporter: SpanExporter | null | undefined
let serviceName = 'merkiai'
const pending: FinishedSpan[] = []

/** Configura el envío (lo usan las apps y las pruebas). `null` = sin colector. */
export function setSpanExporter(e: SpanExporter | null, service?: string): void { exporter = e; if (service) serviceName = service }

function ensureExporter(): SpanExporter | null {
  if (exporter !== undefined) return exporter
  const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim()
  exporter = endpoint ? otlpHttpExporter(endpoint, parseOtlpHeaders(process.env.OTEL_EXPORTER_OTLP_HEADERS), process.env.OTEL_SERVICE_NAME?.trim() || serviceName) : null
  return exporter
}

/** «k=v,k2=v2» → objeto (valores URL-decodificados, como define OTel). PURA. */
export function parseOtlpHeaders(v: string | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of (v ?? '').split(',')) {
    const i = part.indexOf('=')
    if (i > 0) { const k = part.slice(0, i).trim(); const val = part.slice(i + 1).trim(); if (k) { try { out[k] = decodeURIComponent(val) } catch { out[k] = val } } }
  }
  return out
}

const KIND = { internal: 1, server: 2, client: 3, consumer: 5 } as const

/** Spans → cuerpo OTLP/JSON (`/v1/traces`). PURA. */
export function toOtlpJson(spans: FinishedSpan[], service: string): unknown {
  const attr = (k: string, v: string | number | boolean) => ({ key: k, value: typeof v === 'number' ? (Number.isInteger(v) ? { intValue: v } : { doubleValue: v }) : typeof v === 'boolean' ? { boolValue: v } : { stringValue: v } })
  return {
    resourceSpans: [{
      resource: { attributes: [attr('service.name', service)] },
      scopeSpans: [{
        scope: { name: '@merkiai/tracing' },
        spans: spans.map((s) => ({
          traceId: s.traceId, spanId: s.spanId, ...(s.parentSpanId ? { parentSpanId: s.parentSpanId } : {}), name: s.name, kind: KIND[s.kind],
          startTimeUnixNano: String(s.startMs * 1_000_000), endTimeUnixNano: String(s.endMs * 1_000_000),
          attributes: Object.entries(s.attributes).map(([k, v]) => attr(k, v)),
          status: s.ok ? { code: 1 } : { code: 2, message: (s.error ?? '').slice(0, 300) },
        })),
      }],
    }],
  }
}

/** Exportador OTLP/HTTP JSON (cualquier colector OpenTelemetry). */
export function otlpHttpExporter(endpoint: string, headers: Record<string, string>, service: string, doFetch: typeof fetch = fetch): SpanExporter {
  const url = `${endpoint.replace(/\/$/, '')}/v1/traces`
  return async (spans) => {
    const res = await doFetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(toOtlpJson(spans, service)), signal: AbortSignal.timeout(2000) })
    if (!res.ok) throw new Error(`otlp ${res.status}`)
  }
}

async function flush(): Promise<void> {
  const e = ensureExporter()
  if (!e || !pending.length) { pending.length = 0; return }
  const batch = pending.splice(0, pending.length)
  await e(batch).catch(() => undefined) // la observabilidad nunca rompe la operación
}

/** Contexto W3C actual para una llamada saliente (span hijo). null si no hay traza. */
export function traceparentFromContext(): string | null {
  const c = getLogContext()
  return c.traceId && c.spanId ? `00-${c.traceId}-${c.spanId}-01` : null
}

/**
 * Ejecuta `fn` dentro de un span. `parent` (cabecera `traceparent` entrante) solo
 * se usa si no hay ya una traza en el contexto.
 */
export async function withSpan<R>(name: string, attributes: Record<string, string | number | boolean>, fn: () => Promise<R> | R, opts: { kind?: FinishedSpan['kind']; parent?: string | null } = {}): Promise<R> {
  const ctx = getLogContext()
  const incoming = /^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/.exec(String(opts.parent ?? '').toLowerCase())
  const traceId = ctx.traceId ?? incoming?.[1] ?? rand(16)
  const parentSpanId = ctx.spanId ?? incoming?.[2] ?? null
  const isRoot = !ctx.traceId
  const spanId = rand(8)
  const startMs = Date.now()
  const finish = (ok: boolean, err?: unknown) => {
    pending.push({ traceId, spanId, parentSpanId, name, kind: opts.kind ?? 'internal', startMs, endMs: Date.now(), ok, ...(err ? { error: err instanceof Error ? err.message : String(err) } : {}), attributes })
    if (pending.length > 500) pending.splice(0, pending.length - 500)
  }
  return withLogContext({ traceId, spanId }, async () => {
    try {
      const r = await fn()
      finish(true)
      return r
    } catch (e) {
      finish(false, e)
      throw e
    } finally {
      if (isRoot) await flush()
    }
  })
}
