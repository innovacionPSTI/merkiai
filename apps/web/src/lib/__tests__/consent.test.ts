import { makeConsent, parseConsent, serializeConsent, allows, consentCookieString, CONSENT_COOKIE } from '../consent'

describe('HU-152 · consentimiento (puro)', () => {
  const now = new Date('2026-11-28T12:00:00Z')

  it('ida y vuelta por la cookie', () => {
    const c = makeConsent({ analytics: true, marketing: false }, now)
    expect(parseConsent(serializeConsent(c))).toEqual(c)
  })

  it('sin decisión o inválida → null (se vuelve a preguntar)', () => {
    expect(parseConsent(undefined)).toBeNull()
    expect(parseConsent('basura')).toBeNull()
    expect(parseConsent(encodeURIComponent(JSON.stringify({ v: 0, analytics: true, marketing: true })))).toBeNull()
  })

  it('opt-in: sin decisión no se permite nada no esencial', () => {
    expect(allows(null, 'analytics')).toBe(false)
    expect(allows(makeConsent({ analytics: true, marketing: false }), 'analytics')).toBe(true)
    expect(allows(makeConsent({ analytics: true, marketing: false }), 'marketing')).toBe(false)
  })

  it('cookie con caducidad, ruta y samesite', () => {
    const s = consentCookieString(makeConsent({ analytics: false, marketing: false }, now))
    expect(s.startsWith(`${CONSENT_COOKIE}=`)).toBe(true)
    expect(s).toMatch(/path=\/; max-age=\d+; samesite=lax; secure$/)
  })
})
