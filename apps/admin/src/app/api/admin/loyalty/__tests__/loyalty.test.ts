/**
 * @jest-environment node
 *
 * HU-167 · panel de fidelización: acceso por plan, permiso de edición,
 * validación de reglas, auditoría y ajustes.
 */
const mockGate = jest.fn()
const mockSave = jest.fn()
const mockAdjust = jest.fn()
const mockAudit = jest.fn()
jest.mock('@/lib/vertical-gate', () => ({ verticalAccess: () => mockGate() }))
jest.mock('@/lib/roles', () => ({ userCanManageData: (u: { role: string }) => u.role !== 'viewer' }))
jest.mock('@merkiai/tenancy', () => ({ FEATURES: { LOYALTY: 'fidelizacion' } }))
jest.mock('@merkiai/database', () => {
  const real = jest.requireActual('../../../../../../../../packages/database/src/queries/loyalty')
  return {
    normalizeLoyaltyProgram: real.normalizeLoyaltyProgram,
    getLoyaltyProgram: async () => real.DEFAULT_LOYALTY_PROGRAM,
    getLoyaltySummary: async () => ({ issued: 0, redeemed: 0, reversed: 0, adjusted: 0, outstanding: 0, liability: 0, members: 0, top: [] }),
    saveLoyaltyProgram: (...a: unknown[]) => mockSave(...a),
    adjustLoyaltyPoints: (...a: unknown[]) => mockAdjust(...a),
    getLoyaltyBalance: async () => 55,
    logAudit: (...a: unknown[]) => mockAudit(...a),
  }
})
import { NextRequest } from 'next/server'
import { GET, PUT } from '../route'
import { POST as ADJUST } from '../adjust/route'

const req = (url: string, method: string, b: unknown) => new NextRequest(`http://localhost${url}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
const admin = { user: { tenantId: 't1', email: 'a@b.co', role: 'admin' }, db: {} }

beforeEach(() => {
  mockGate.mockReset().mockResolvedValue(admin)
  mockSave.mockReset().mockResolvedValue(undefined); mockAdjust.mockReset().mockResolvedValue(undefined); mockAudit.mockReset().mockResolvedValue(undefined)
})

it('sin plan o sin sección → 401; lector no edita', async () => {
  mockGate.mockResolvedValueOnce(null)
  expect((await GET()).status).toBe(401)
  mockGate.mockResolvedValueOnce({ ...admin, user: { ...admin.user, role: 'viewer' } })
  expect((await PUT(req('/api/admin/loyalty', 'PUT', { enabled: true, spendPerPoint: 1000, pointValue: 10, minRedeemPoints: 100 }))).status).toBe(403)
})

it('guarda reglas válidas con auditoría; rechaza un punto que vale más de lo que cuesta', async () => {
  expect((await PUT(req('/api/admin/loyalty', 'PUT', { enabled: true, spendPerPoint: 10, pointValue: 20, minRedeemPoints: 1 }))).status).toBe(400)
  const r = await PUT(req('/api/admin/loyalty', 'PUT', { enabled: true, spendPerPoint: 1000, pointValue: 10, minRedeemPoints: 100 }))
  expect(r.status).toBe(200)
  expect(mockSave).toHaveBeenCalledWith({}, 't1', { enabled: true, spendPerPoint: 1000, pointValue: 10, minRedeemPoints: 100 })
  expect(mockAudit.mock.calls[0][1]).toMatchObject({ action: 'loyalty.program_update' })
})

it('ajuste: cliente válido, error de validación y auditoría', async () => {
  expect((await ADJUST(req('/api/admin/loyalty/adjust', 'POST', { customerId: 'x', delta: 5, note: 'ok' }))).status).toBe(400)
  mockAdjust.mockRejectedValueOnce(new Error('Escribe el motivo del ajuste.'))
  const id = '11111111-1111-1111-1111-111111111111'
  expect((await ADJUST(req('/api/admin/loyalty/adjust', 'POST', { customerId: id, delta: 5, note: '' }))).status).toBe(400)
  const ok = await ADJUST(req('/api/admin/loyalty/adjust', 'POST', { customerId: id, delta: 5, note: 'regalo' }))
  expect(await ok.json()).toEqual({ balance: 55 })
  expect(mockAudit.mock.calls[0][1]).toMatchObject({ action: 'loyalty.adjust', entityId: id })
})
