import { trustedHost, trustedOrigin, normalizeRequestHost, forwardedHostMismatch } from '../trusted-host'

const hdr = (o: Record<string, string>) => (n: string) => o[n] ?? null

describe('HU-520 · host confiable', () => {
  it('usa solo Host y siempre https (ignora X-Forwarded-*)', () => {
    const g = hdr({ host: 'Tienda.Example.com:443', 'x-forwarded-host': 'evil.example', 'x-forwarded-proto': 'http' })
    expect(trustedHost(g)).toBe('tienda.example.com')
    expect(trustedOrigin(g)).toBe('https://tienda.example.com')
  })
  it('desarrollo local: http y conserva el puerto', () => {
    expect(trustedOrigin(hdr({ host: 'localhost:3000' }))).toBe('http://localhost:3000')
    expect(trustedOrigin(hdr({ host: 'demo.localhost:3001' }))).toBe('http://demo.localhost:3001')
  })
  it('rechaza hosts con caracteres de inyección', () => {
    for (const bad of ['evil.com/x', 'a b.com', 'evil.com@x', 'x.com,y.com', '..x.com', 'x.com?', '<script>'])
      expect(normalizeRequestHost(bad)).toBe('')
    expect(trustedOrigin(hdr({}))).toBe('')
  })
  it('detecta X-Forwarded-Host distinto del Host', () => {
    expect(forwardedHostMismatch(hdr({ host: 'a.com' }))).toBe(false)
    expect(forwardedHostMismatch(hdr({ host: 'a.com', 'x-forwarded-host': 'A.com:443' }))).toBe(false)
    expect(forwardedHostMismatch(hdr({ host: 'a.com', 'x-forwarded-host': 'b.com' }))).toBe(true)
    expect(forwardedHostMismatch(hdr({ host: 'a.com', 'x-forwarded-host': 'b.com, a.com' }))).toBe(true)
  })
})
