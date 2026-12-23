/** @jest-environment node */
import { baseUrlFromRequest, resolveBaseUrl } from '../base-url'

const req = (h: Record<string, string>) => ({ headers: new Headers(h) })

describe('HU-520 · URL base desde la petición', () => {
  it('ignora X-Forwarded-Host y X-Forwarded-Proto (no se puede inyectar el dominio de los enlaces)', () => {
    expect(baseUrlFromRequest(req({ host: 'tienda.example.com', 'x-forwarded-host': 'evil.example', 'x-forwarded-proto': 'http' }))).toBe('https://tienda.example.com')
  })
  it('rechaza un Host con caracteres de inyección y cae al dominio configurado', () => {
    process.env.NEXT_PUBLIC_SITE_URL = 'https://merkiai.test/'
    expect(baseUrlFromRequest(req({ host: 'evil.com/@x' }))).toBe('https://merkiai.test')
  })
  it('el dominio canónico de la tienda tiene prioridad sobre la petición', () => {
    expect(resolveBaseUrl(req({ host: 'otro.example.com' }), { primaryDomain: 'mitienda.co' })).toBe('https://mitienda.co')
  })
})
