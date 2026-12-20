/** HU-199 · id de correlación por solicitud. */
import { resolveRequestId } from '../request-id'

describe('resolveRequestId', () => {
  it('respeta un id seguro que ya trae la solicitud', () => {
    expect(resolveRequestId('req_0123456789', () => 'nuevo')).toBe('req_0123456789')
    expect(resolveRequestId(' 7f1c2d3e-aaaa-bbbb-cccc-000000000000 ', () => 'nuevo')).toBe('7f1c2d3e-aaaa-bbbb-cccc-000000000000')
  })
  it('genera uno nuevo si falta, es corto o trae caracteres peligrosos', () => {
    expect(resolveRequestId(null, () => 'nuevo')).toBe('nuevo')
    expect(resolveRequestId('abc', () => 'nuevo')).toBe('nuevo')
    expect(resolveRequestId('x\r\nSet-Cookie: a=b', () => 'nuevo')).toBe('nuevo')
    expect(resolveRequestId('a'.repeat(200), () => 'nuevo')).toBe('nuevo')
  })
  it('por defecto usa UUID', () => {
    expect(resolveRequestId(undefined)).toMatch(/^[0-9a-f-]{36}$/)
  })
})
