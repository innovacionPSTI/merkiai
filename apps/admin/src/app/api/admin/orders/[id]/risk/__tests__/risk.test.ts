/**
 * @jest-environment node
 *
 * HU-145 · revisión del riesgo: permisos, decisión válida, auditoría y nunca cancela.
 */
const mockEnsure = jest.fn()
const mockSet = jest.fn()
const mockAudit = jest.fn()
const mockUser = jest.fn()
jest.mock('@/lib/auth', () => ({ getAdminUser: () => mockUser() }))
jest.mock('@/lib/roles', () => ({ userCanAccess: (u: { allowedSections: string[] }, s: string) => u.allowedSections.includes(s) }))
jest.mock('@/lib/admin-db', () => ({ getAdminDb: () => ({}) }))
jest.mock('@merkiai/database', () => ({
  ensureOrderRisk: (...a: unknown[]) => mockEnsure(...a),
  setOrderRiskReview: (...a: unknown[]) => mockSet(...a),
  logAudit: (...a: unknown[]) => mockAudit(...a),
}))
import { NextRequest } from 'next/server'
import { PATCH } from '../route'

const req = (b: unknown) => new NextRequest('http://localhost/x', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
const ctx = { params: Promise.resolve({ id: '7' }) }
beforeEach(() => {
  ;[mockEnsure, mockSet, mockAudit].forEach((m) => m.mockReset())
  mockUser.mockReset().mockResolvedValue({ email: 'a@b.co', tenantId: 't1', role: 'admin', allowedSections: ['pedidos'] })
  mockEnsure.mockResolvedValue(new Map([[7, { order_id: 7, score: 65, level: 'high', signals: [{ rule: 'amount_outlier', weight: 35, detail: 'x' }], review_status: 'pending' }]]))
})

it('sin acceso a pedidos → 403; decisión inválida → 400', async () => {
  mockUser.mockResolvedValueOnce({ email: 'a@b.co', tenantId: 't1', allowedSections: ['contenido'] })
  expect((await PATCH(req({ decision: 'hold' }), ctx)).status).toBe(403)
  expect((await PATCH(req({ decision: 'cancel' }), ctx)).status).toBe(400)
})

it('retener: guarda la revisión y audita (no toca el pedido)', async () => {
  const r = await PATCH(req({ decision: 'hold' }), ctx)
  expect(r.status).toBe(200)
  expect(mockSet).toHaveBeenCalledWith({}, 't1', 7, 'hold', 'a@b.co')
  expect(mockAudit).toHaveBeenCalledWith({}, expect.objectContaining({ action: 'order.risk_review', entityId: 7, metadata: expect.objectContaining({ rules: ['amount_outlier'] }) }))
})
