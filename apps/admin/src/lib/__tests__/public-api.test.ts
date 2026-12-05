/**
 * @jest-environment node
 */
/** HU-165 · autenticación de la API pública v1. */
const verifyApiKey = jest.fn()
const checkRateLimit = jest.fn()
jest.mock('@merkiai/database', () => ({
  tenantFromApiKey: (k: string) => (k.startsWith('mk_') ? '11111111-1111-1111-1111-111111111111' : null),
  verifyApiKey: (...a: unknown[]) => verifyApiKey(...a),
  checkRateLimit: (...a: unknown[]) => checkRateLimit(...a),
}))
jest.mock('../admin-db', () => ({ getAdminDb: () => ({}) }))

import { NextRequest } from 'next/server'
import { authenticateApi, intParam, isoParam } from '../public-api'

const req = (auth?: string) => new NextRequest('https://admin.example.com/api/v1/orders', { headers: auth ? { authorization: auth } : {} })

beforeEach(() => { verifyApiKey.mockReset(); checkRateLimit.mockReset().mockResolvedValue({ allowed: true }) })

describe('authenticateApi', () => {
  it('401 sin cabecera o con formato inválido', async () => {
    for (const h of [undefined, 'Basic x', 'Bearer otra']) {
      const r = await authenticateApi(req(h), 'orders:read')
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.res.status).toBe(401)
    }
    expect(verifyApiKey).not.toHaveBeenCalled()
  })
  it('401 si la llave no existe o está revocada', async () => {
    verifyApiKey.mockResolvedValue(null)
    const r = await authenticateApi(req('Bearer mk_abc_def'), 'orders:read')
    expect(!r.ok && r.res.status).toBe(401)
  })
  it('403 si falta el permiso del recurso', async () => {
    verifyApiKey.mockResolvedValue({ id: 3, scopes: ['products:read'] })
    const r = await authenticateApi(req('Bearer mk_abc_def'), 'orders:read')
    expect(!r.ok && r.res.status).toBe(403)
  })
  it('429 al superar el límite por llave', async () => {
    verifyApiKey.mockResolvedValue({ id: 3, scopes: ['orders:read'] })
    checkRateLimit.mockResolvedValue({ allowed: false })
    const r = await authenticateApi(req('Bearer mk_abc_def'), 'orders:read')
    expect(!r.ok && r.res.status).toBe(429)
    expect(checkRateLimit.mock.calls[0][1]).toMatchObject({ bucket: 'api.v1', ident: '3', max: 120 })
  })
  it('ok con llave válida y permiso', async () => {
    verifyApiKey.mockResolvedValue({ id: 3, scopes: ['orders:read'] })
    const r = await authenticateApi(req('Bearer mk_abc_def'), 'orders:read')
    expect(r).toMatchObject({ ok: true, tenantId: '11111111-1111-1111-1111-111111111111', keyId: 3 })
  })
})

describe('parámetros', () => {
  it('intParam y isoParam', () => {
    expect(intParam('5')).toBe(5); expect(intParam('-1')).toBeNull(); expect(intParam('x')).toBeNull(); expect(intParam(null)).toBeNull()
    expect(isoParam('2026-01-02')).toBe('2026-01-02T00:00:00.000Z'); expect(isoParam('nope')).toBeNull()
  })
})
