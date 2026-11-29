import { redactForLog, redactString } from '../redact'

describe('HU-185 · redacción para logs', () => {
  it('enmascara correos, PAN, Bearer, JWT y llaves aunque la clave sea inocente', () => {
    const s = redactString('pago de ana@correo.co con 4111 1111 1111 1111, Bearer abc.def-123, eyJhbGciOi.eyJzdWIiOi.c2lnbmF0dXJl y sk_live_ABCDEFGH1234')
    expect(s).not.toMatch(/ana@correo\.co|4111|abc\.def|eyJhbGciOi|sk_live_/)
    expect(s).toContain('[email]')
    expect(s).toContain('[pan]')
  })
  it('no toca números cortos (montos, ids)', () => {
    expect(redactString('orden 12345 por 150000')).toBe('orden 12345 por 150000')
  })
  it('redacta por clave y recursivamente', () => {
    const out = redactForLog({ CodigoRespuesta: '1', correo: 'x@y.co', datos: { token: 'abc', nota: 'cliente x@y.co' } }) as Record<string, any>
    expect(out.CodigoRespuesta).toBe('1')
    expect(out.correo).toBe('[redacted]')
    expect(out.datos.token).toBe('[redacted]')
    expect(out.datos.nota).toBe('cliente [email]')
  })
})
