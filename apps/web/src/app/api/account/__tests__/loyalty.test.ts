/**
 * @jest-environment node
 *
 * HU-167 · Mis puntos: sesión, plan, programa apagado, saldo y canje idempotente.
 */
const mockUser = jest.fn()
const mockEnt = jest.fn()
const mockProgram = jest.fn()
const mockRedeem = jest.fn()
const mockAudit = jest.fn()
jest.mock('@/stack', () => ({ stackServerApp: { getUser: () => mockUser() } }))
jest.mock('@/lib/tenant-context', () => ({ resolveTenant: async () => ({ tenantId: 't1', entitlements: mockEnt() }) }))
jest.mock('@/lib/machine-db', () => ({ getMachineDb: () => ({}) }))
jest.mock('@/lib/request-pricing', () => ({ getApiPricing: async () => ({ baseCurrency: 'COP' }) }))
jest.mock('@merkiai/tenancy', () => ({ FEATURES: { LOYALTY: 'fidelizacion' }, resolveFeature: (e: Record<string, boolean> | null, k: string) => e === null || e[k] === true }))
jest.mock('@merkiai/database', () => ({
  getLoyaltyProgram: () => mockProgram(),
  getLoyaltyBalance: async () => 250,
  listLoyaltyLedger: async () => [{ id: 1, delta: 250, reason: 'earn', created_at: '2026-12-01' }],
  getStoreCreditBalance: async () => 0,
  findCustomerIdByStackId: async () => 'c1',
  checkRateLimit: async () => ({ allowed: true }),
  redeemLoyaltyPoints: (...a: unknown[]) => mockRedeem(...a),
  logAudit: (...a: unknown[]) => mockAudit(...a),
}))
import { NextRequest } from 'next/server'
import { GET, POST } from '../loyalty/route'

const prog = { enabled: true, spendPerPoint: 1000, pointValue: 10, minRedeemPoints: 100 }
const post = (b: unknown) => new NextRequest('http://localhost/api/account/loyalty', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })

beforeEach(() => {
  mockUser.mockReset().mockResolvedValue({ id: 'u1', primaryEmail: 'a@b.co' })
  mockEnt.mockReset().mockReturnValue({ fidelizacion: true })
  mockProgram.mockReset().mockResolvedValue(prog)
  mockRedeem.mockReset(); mockAudit.mockReset().mockResolvedValue(undefined)
})

it('401 sin sesión; apagado por plan o por la tienda', async () => {
  mockUser.mockResolvedValueOnce(null)
  expect((await GET()).status).toBe(401)
  mockEnt.mockReturnValueOnce({ fidelizacion: false })
  expect(await (await GET()).json()).toEqual({ enabled: false })
  mockProgram.mockResolvedValueOnce({ ...prog, enabled: false })
  expect(await (await GET()).json()).toEqual({ enabled: false })
})

it('devuelve saldo, reglas y movimientos en la moneda base', async () => {
  const d = await (await GET()).json()
  expect(d).toMatchObject({ enabled: true, balance: 250, storeCredit: 0, currency: 'COP', program: prog })
  expect(d.entries).toHaveLength(1)
})

it('canje: valida entrada, llama la RPC con la clave y audita solo la primera vez', async () => {
  expect((await POST(post({ points: 100, key: 'x' }))).status).toBe(400)
  expect((await POST(post({ points: 1.5, key: 'abcdefgh12' }))).status).toBe(400)
  mockRedeem.mockResolvedValueOnce({ ok: true, points: 100, credit: 1000 })
  expect(await (await POST(post({ points: 100, key: 'abcdefgh12' }))).json()).toEqual({ ok: true, points: 100, credit: 1000 })
  expect(mockRedeem.mock.calls[0][1]).toEqual({ tenantId: 't1', customerId: 'c1', points: 100, idempotencyKey: 'abcdefgh12' })
  expect(mockAudit).toHaveBeenCalledTimes(1)
  mockRedeem.mockResolvedValueOnce({ ok: true, points: 100, credit: 1000, duplicate: true })
  await POST(post({ points: 100, key: 'abcdefgh12' }))
  expect(mockAudit).toHaveBeenCalledTimes(1)
  mockRedeem.mockResolvedValueOnce({ ok: false, reason: 'balance', balance: 20 })
  expect((await POST(post({ points: 100, key: 'abcdefgh13' }))).status).toBe(400)
})
