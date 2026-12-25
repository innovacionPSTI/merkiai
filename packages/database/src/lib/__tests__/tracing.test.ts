import type { FinishedSpan } from '../tracing'
// Next expone AsyncLocalStorage como global (node y edge); en Jest se simula antes de cargar los módulos.
;(globalThis as unknown as { AsyncLocalStorage: unknown }).AsyncLocalStorage = jest.requireActual('node:async_hooks').AsyncLocalStorage
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { withSpan, setSpanExporter, toOtlpJson, parseOtlpHeaders, traceparentFromContext, otlpHttpExporter } = require('../tracing') as typeof import('../tracing')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { getLogContext } = require('../redact') as typeof import('../redact')

afterEach(() => setSpanExporter(null))

describe('HU-199 F2 · spans', () => {
  it('anida spans en la misma traza, los deja en el contexto de logs y exporta al cerrar la raíz', async () => {
    const batches: FinishedSpan[][] = []
    setSpanExporter(async (s) => { batches.push(s) }, 'merkiai-test')
    let inner: { traceId?: string | null; spanId?: string | null } = {}
    let tp: string | null = null
    await withSpan('raiz', { a: 1 }, async () => {
      await withSpan('hijo', { b: 'x' }, async () => { inner = { ...getLogContext() }; tp = traceparentFromContext() })
    })
    expect(batches).toHaveLength(1)
    const [hijo, raiz] = batches[0]
    expect(hijo.name).toBe('hijo')
    expect(hijo.traceId).toBe(raiz.traceId)
    expect(hijo.parentSpanId).toBe(raiz.spanId)
    expect(raiz.parentSpanId).toBeNull()
    expect(inner.traceId).toBe(raiz.traceId)
    expect(tp).toBe(`00-${raiz.traceId}-${hijo.spanId}-01`)
  })
  it('continúa una traza entrante y marca el error sin ocultarlo', async () => {
    const batches: FinishedSpan[][] = []
    setSpanExporter(async (s) => { batches.push(s) })
    const T = '4bf92f3577b34da6a3ce929d0e0e4736', S = '00f067aa0ba902b7'
    await expect(withSpan('falla', {}, async () => { throw new Error('boom') }, { kind: 'server', parent: `00-${T}-${S}-01` })).rejects.toThrow('boom')
    expect(batches[0][0]).toMatchObject({ traceId: T, parentSpanId: S, ok: false, error: 'boom', kind: 'server' })
  })
  it('un colector caído nunca rompe la operación', async () => {
    setSpanExporter(async () => { throw new Error('colector caído') })
    await expect(withSpan('ok', {}, async () => 42)).resolves.toBe(42)
  })
  it('formato OTLP/JSON y cabeceras', async () => {
    const span: FinishedSpan = { traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), parentSpanId: null, name: 'x', kind: 'consumer', startMs: 1000, endMs: 1500, ok: true, attributes: { n: 2, s: 'v', f: 1.5, ok: true } }
    const j = toOtlpJson([span], 'svc') as { resourceSpans: Array<{ resource: { attributes: unknown[] }; scopeSpans: Array<{ spans: Array<Record<string, unknown>> }> }> }
    const out = j.resourceSpans[0].scopeSpans[0].spans[0]
    expect(out).toMatchObject({ kind: 5, startTimeUnixNano: '1000000000', endTimeUnixNano: '1500000000', status: { code: 1 } })
    expect(out.attributes).toEqual([{ key: 'n', value: { intValue: 2 } }, { key: 's', value: { stringValue: 'v' } }, { key: 'f', value: { doubleValue: 1.5 } }, { key: 'ok', value: { boolValue: true } }])
    expect(parseOtlpHeaders('x-api-key=abc%3D,  dd = 1 ,malo')).toEqual({ 'x-api-key': 'abc=', dd: '1' })
    const calls: Array<{ url: string; init: RequestInit }> = []
    const f = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(null, { status: 200 }) }) as unknown as typeof fetch
    await otlpHttpExporter('https://otlp.example.com/', { 'x-api-key': 'k' }, 'svc', f)([span])
    expect(calls[0].url).toBe('https://otlp.example.com/v1/traces')
    expect((calls[0].init.headers as Record<string, string>)['x-api-key']).toBe('k')
  })
})
