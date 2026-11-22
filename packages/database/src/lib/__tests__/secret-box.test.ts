import { randomBytes } from 'node:crypto'
import { parseKeyring, sealCredentials, openCredentials, resealCredentials, isSealed } from '../secret-box'

const k1 = `k1:${randomBytes(32).toString('base64')}`
const k2 = `k2:${randomBytes(32).toString('base64')}`

describe('HU-184 · secret-box', () => {
  const creds = { private_key: 'prv_test_123', events_secret: 's3cr3t' }

  it('cifra y descifra (AES-256-GCM) sin dejar el secreto en claro', () => {
    const ring = parseKeyring(k1)
    const sealed = sealCredentials(creds, ring)
    expect(isSealed(sealed)).toBe(true)
    expect(JSON.stringify(sealed)).not.toContain('prv_test_123')
    expect(openCredentials(sealed, ring)).toEqual(creds)
  })

  it('registros previos en claro se leen igual (compatibilidad)', () => {
    expect(openCredentials(creds, parseKeyring(k1))).toEqual(creds)
  })

  it('rotación: la llave nueva cifra, la anterior aún descifra; reseal es idempotente', () => {
    const old = sealCredentials(creds, parseKeyring(k1))
    const ring = parseKeyring(`${k2},${k1}`)
    const next = resealCredentials(old, ring)
    expect((next as { kid: string }).kid).toBe('k2')
    expect(openCredentials(next, ring)).toEqual(creds)
    expect(resealCredentials(next, ring)).toBeNull()
  })

  it('fail-closed: sin la llave del registro no descifra; manipulado no descifra', () => {
    const sealed = sealCredentials(creds, parseKeyring(k1)) as Record<string, string>
    expect(() => openCredentials(sealed, parseKeyring(k2))).toThrow('no disponible')
    const tampered = { ...sealed, data: Buffer.from('x' + sealed.data).toString('base64') }
    expect(() => openCredentials(tampered, parseKeyring(k1))).toThrow()
  })

  it('sin llaves guarda en claro, salvo CREDENTIALS_ENCRYPTION_REQUIRED=true', () => {
    expect(sealCredentials(creds, parseKeyring(''))).toEqual(creds)
    process.env.CREDENTIALS_ENCRYPTION_REQUIRED = 'true'
    try { expect(() => sealCredentials(creds, parseKeyring(''))).toThrow('requerido') }
    finally { delete process.env.CREDENTIALS_ENCRYPTION_REQUIRED }
  })

  it('rechaza llaves de tamaño incorrecto o kid inválido', () => {
    expect(() => parseKeyring(`k1:${randomBytes(16).toString('base64')}`)).toThrow('32 bytes')
    expect(() => parseKeyring(`k 1:${randomBytes(32).toString('base64')}`)).toThrow('kid inválido')
  })
})
