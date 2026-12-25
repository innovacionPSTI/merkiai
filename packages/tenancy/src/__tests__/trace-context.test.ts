import { parseTraceparent, formatTraceparent, continueTrace, childTrace } from '../trace-context'

const seq = (b: number) => (n: number) => new Uint8Array(n).fill(b)
const T = '4bf92f3577b34da6a3ce929d0e0e4736'
const S = '00f067aa0ba902b7'

describe('HU-199 F2 · traceparent W3C', () => {
  it('lee y escribe la cabecera; rechaza formatos e ids en cero', () => {
    expect(parseTraceparent(`00-${T}-${S}-01`)).toEqual({ traceId: T, spanId: S, sampled: true })
    expect(parseTraceparent(`00-${T}-${S}-00`)?.sampled).toBe(false)
    expect(parseTraceparent(`00-${'0'.repeat(32)}-${S}-01`)).toBeNull()
    expect(parseTraceparent(`00-${T}-${'0'.repeat(16)}-01`)).toBeNull()
    expect(parseTraceparent('basura')).toBeNull()
    expect(formatTraceparent({ traceId: T, spanId: S })).toBe(`00-${T}-${S}-01`)
  })
  it('continúa la traza entrante con un span hijo, o abre una nueva', () => {
    const c = continueTrace(`00-${T}-${S}-01`, seq(0xab))
    expect(c).toEqual({ traceId: T, spanId: 'abababababababab', parentSpanId: S, sampled: true })
    const n = continueTrace(null, seq(0x11))
    expect(n.traceId).toBe('11'.repeat(16))
    expect(n.parentSpanId).toBeNull()
    expect(childTrace({ traceId: T, spanId: S }, seq(0x22))).toMatchObject({ traceId: T, parentSpanId: S, spanId: '22'.repeat(8) })
  })
})
