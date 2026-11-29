/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server'

const saveCartSnapshot = jest.fn()
const getStoreConfig = jest.fn()
jest.mock('@merkiai/database', () => ({
  ...require('@merkiai/database/testing').realDataFns(),
  saveCartSnapshot: (...a: unknown[]) => saveCartSnapshot(...a),
  getStoreConfig: (...a: unknown[]) => getStoreConfig(...a),
  checkRateLimit: jest.fn(async () => ({ allowed: true })),
}))
jest.mock('@/lib/machine-db', () => ({ getMachineDb: jest.fn(() => ({})) }))
jest.mock('@/lib/tenant-context', () => ({ resolveTenant: jest.fn(async () => ({ tenantId: 't1' })) }))
jest.mock('@/lib/request-locale', () => ({ getRequestLocale: jest.fn(async () => ({ locale: 'es-CO', defaultLocale: 'es-CO' })) }))

import { POST } from '../cart/snapshot/route'

const req = (body: unknown) => new NextRequest('http://tienda.test/api/cart/snapshot', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const items = [{ variantId: 1, productName: 'Camiseta', price: 50000, qty: 1 }]

describe('POST /api/cart/snapshot (HU-109)', () => {
  beforeEach(() => jest.clearAllMocks())

  it('correo inválido → 400', async () => {
    expect((await POST(req({ email: 'x', items }))).status).toBe(400)
  })

  it('tienda sin el recordatorio activo → 204 sin guardar', async () => {
    getStoreConfig.mockResolvedValue({ abandoned_cart_enabled: false })
    expect((await POST(req({ email: 'ana@correo.co', items }))).status).toBe(204)
    expect(saveCartSnapshot).not.toHaveBeenCalled()
  })

  it('activo → guarda ítems saneados y moneda válida', async () => {
    getStoreConfig.mockResolvedValue({ abandoned_cart_enabled: true })
    const res = await POST(req({ email: 'ana@correo.co', items: [...items, { variantId: 'x' }], currency: 'USD', name: 'Ana' }))
    expect(res.status).toBe(204)
    expect(saveCartSnapshot).toHaveBeenCalledWith(expect.anything(), 't1', expect.objectContaining({
      email: 'ana@correo.co', currency: 'USD', locale: 'es-CO', customerName: 'Ana',
      items: [expect.objectContaining({ variantId: 1, productName: 'Camiseta' })],
    }))
  })

  it('un error interno nunca rompe el checkout (204)', async () => {
    getStoreConfig.mockRejectedValue(new Error('db caída'))
    expect((await POST(req({ email: 'ana@correo.co', items }))).status).toBe(204)
  })
})
