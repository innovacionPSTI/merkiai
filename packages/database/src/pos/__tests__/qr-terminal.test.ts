/** HU-505 / HU-506 · QR propio, configuración del QR de pago y respuestas del datáfono. */
import { createHash } from 'crypto'
import { qrMatrix, qrSvg } from '../qr'
import { normalizeQrPayment, qrTenderReference, parseTerminalResponse, terminalTenderReference, normalizePosSettings } from '../domain'

const hash = (m: boolean[][]) => createHash('sha256').update(m.map((r) => r.map((b) => (b ? 1 : 0)).join('')).join('\n')).digest('hex').slice(0, 16)

describe('qrMatrix', () => {
  // Matrices verificadas al decodificarlas con un lector independiente (jsQR); fijan la regresión.
  it('versión y contenido conocidos', () => {
    const a = qrMatrix('hola')
    expect(a).toHaveLength(21)
    expect(hash(a)).toBe('c7f01e87d0987905')
    const b = qrMatrix('https://merkiai.com/pagar?ref=ABC123&monto=45000')
    expect(b).toHaveLength(33)
    expect(hash(b)).toBe('f80e2ea9ce63e868')
  })
  it('patrones de búsqueda en tres esquinas', () => {
    const m = qrMatrix('Bre-B @tienda')
    const n = m.length
    for (const [x, y] of [[0, 0], [n - 7, 0], [0, n - 7]]) {
      expect(m[y][x]).toBe(true); expect(m[y + 1][x + 1]).toBe(false); expect(m[y + 3][x + 3]).toBe(true)
    }
  })
  it('crece de versión con el texto y tiene un límite', () => {
    expect(qrMatrix('x'.repeat(150)).length).toBe(49)
    expect(() => qrMatrix('x'.repeat(2000))).toThrow(/demasiado largo/)
  })
  it('SVG solo con rectángulos (el texto no se inserta como marcado)', () => {
    const svg = qrSvg('<script>alert(1)</script>')
    expect(svg).toMatch(/^<svg /)
    expect(svg).not.toContain('script')
  })
})

describe('QR de pago', () => {
  it('se apaga sin contenido y limpia caracteres de control', () => {
    expect(normalizeQrPayment({ enabled: true, payload: '  ' }).enabled).toBe(false)
    expect(normalizeQrPayment({ enabled: true, payload: 'llave\u0007@tienda', label: '' })).toEqual({ enabled: true, label: 'Bre-B', payload: 'llave@tienda', instructions: '' })
    expect(normalizePosSettings({}).qrPayment.enabled).toBe(false)
  })
  it('referencia del pago', () => {
    expect(qrTenderReference('Nequi', ' 12a-34 ')).toBe('QR Nequi · 12a-34')
    expect(qrTenderReference('Nequi', '12')).toBeNull()
  })
})

describe('datáfono', () => {
  it('aprobado con autorización, marca y últimos 4', () => {
    const r = parseTerminalResponse({ status: 'APPROVED', authCode: 'A1-23', last4: '4242', brand: 'Visa' })
    expect(r).toEqual({ status: 'approved', authCode: 'A123', last4: '4242', brand: 'Visa', receipt: null })
    expect(terminalTenderReference(r as never)).toBe('Visa *4242 Aut A123')
  })
  it('no acepta más que los últimos 4 dígitos ni aprobación sin autorización', () => {
    expect(parseTerminalResponse({ status: 'approved', authCode: 'X9', last4: '4111111111111111' })).toMatchObject({ last4: null })
    expect(parseTerminalResponse({ status: 'approved' })).toMatchObject({ status: 'error' })
  })
  it('rechazado, pendiente o inválido', () => {
    expect(parseTerminalResponse({ status: 'declined', message: 'Fondos insuficientes' })).toEqual({ status: 'declined', message: 'Fondos insuficientes' })
    expect(parseTerminalResponse({ status: 'pending' })).toEqual({ status: 'pending' })
    expect(parseTerminalResponse(null)).toMatchObject({ status: 'error' })
  })
})
