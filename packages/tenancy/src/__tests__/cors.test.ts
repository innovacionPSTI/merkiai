import { corsDecision, corsHeaders, parseAllowedOrigins } from '../security'

describe('HU-202 · CORS', () => {
  const allowed = parseAllowedOrigins(' https://socio.example.com/ , http://localhost:3005, *, ftp://x, https://a.example.com/path ')

  it('parseAllowedOrigins normaliza y descarta comodines/rutas/esquemas inválidos', () => {
    expect(allowed).toEqual(['https://socio.example.com', 'http://localhost:3005'])
  })
  it('sin Origin o mismo host → same-origin', () => {
    expect(corsDecision(null, 'tienda.example.com', allowed)).toEqual({ kind: 'same-origin' })
    expect(corsDecision('https://tienda.example.com', 'tienda.example.com', allowed)).toEqual({ kind: 'same-origin' })
  })
  it('cross-origin por defecto denegado; "null" denegado', () => {
    expect(corsDecision('https://malo.example.net', 'tienda.example.com', allowed)).toEqual({ kind: 'denied' })
    expect(corsDecision('null', 'tienda.example.com', allowed)).toEqual({ kind: 'denied' })
  })
  it('origen en la allowlist → allowed', () => {
    expect(corsDecision('https://SOCIO.example.com', 'tienda.example.com', allowed)).toEqual({ kind: 'allowed', origin: 'https://socio.example.com' })
  })
  it('cabeceras sin comodín ni credenciales', () => {
    const h = corsHeaders('https://socio.example.com')
    expect(h['Access-Control-Allow-Origin']).toBe('https://socio.example.com')
    expect(Object.keys(h)).not.toContain('Access-Control-Allow-Credentials')
    expect(h.Vary).toBe('Origin')
  })
})
