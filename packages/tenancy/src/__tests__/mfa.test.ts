import { parseMfaPolicy, mfaPending } from '../mfa'

describe('HU-117 · política 2FA', () => {
  it('parsea la variable', () => {
    expect(parseMfaPolicy('true')).toBe('all')
    expect(parseMfaPolicy(' ALL ')).toBe('all')
    expect(parseMfaPolicy('admins')).toBe('admins')
    expect(parseMfaPolicy('')).toBe('off')
    expect(parseMfaPolicy(undefined)).toBe('off')
    expect(parseMfaPolicy('false')).toBe('off')
  })
  it('con 2FA activo nunca queda pendiente', () => {
    expect(mfaPending({ enrolled: true, role: 'admin', policy: 'all' })).toBe(false)
  })
  it('all exige a todos; admins solo a super_admin/admin; off a nadie', () => {
    expect(mfaPending({ enrolled: false, role: 'vendedor', policy: 'all' })).toBe(true)
    expect(mfaPending({ enrolled: false, role: 'vendedor', policy: 'admins' })).toBe(false)
    expect(mfaPending({ enrolled: false, role: 'super_admin', policy: 'admins' })).toBe(true)
    expect(mfaPending({ enrolled: false, role: 'admin', policy: 'off' })).toBe(false)
  })
})
