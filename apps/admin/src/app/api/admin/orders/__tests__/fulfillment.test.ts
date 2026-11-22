/**
 * @jest-environment node
 *
 * HU-179 · reasignación manual de la sede que despacha un pedido.
 */
const user = { id: 'u1', email: 'ops@example.com', role: 'admin', tenantId: 't1' }
const getAdminUser = jest.fn(async () => user as typeof user | null)
jest.mock('@/lib/auth', () => ({ getAdminUser: () => getAdminUser() }))
jest.mock('@/lib/admin-db', () => ({ getAdminDb: () => ({}) }))
const reassign = jest.fn(async () => ({ ok: true, moved: 2 }) as { ok: boolean; moved?: number; error?: string; status?: number })
const logAudit = jest.fn(async () => undefined)
jest.mock('@merkiai/database', () => ({
  findOrderById: jest.fn(async (id: number) => ({ data: id === 7 ? { id: 7, order_number: 'ORD-7' } : null })),
  reassignFulfillmentLocation: (...a: unknown[]) => reassign(...(a as [])),
  logAudit: (...a: unknown[]) => logAudit(...(a as [])),
}))

import { NextRequest } from 'next/server'
import { POST } from '../[id]/fulfillment/route'

const call = (id: string, body: object) => POST(
  new NextRequest(`http://localhost/api/admin/orders/${id}/fulfillment`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  { params: Promise.resolve({ id }) },
)

beforeEach(() => { jest.clearAllMocks(); getAdminUser.mockResolvedValue(user) })

it('reasigna la sede, mueve inventario y audita', async () => {
  const res = await call('7', { location_id: 3 })
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({ ok: true, moved: 2 })
  expect(reassign).toHaveBeenCalledWith({}, 'ORD-7', 3, { force: false })
  expect(logAudit).toHaveBeenCalledWith({}, expect.objectContaining({ action: 'order.fulfillment_location', entityId: 'ORD-7' }))
})

it('pedido con guía → 409 de la capa de datos', async () => {
  reassign.mockResolvedValueOnce({ ok: false, error: 'El pedido ya tiene guía: no se puede cambiar la sede', status: 409 })
  expect((await call('7', { location_id: 3 })).status).toBe(409)
  expect(logAudit).not.toHaveBeenCalled()
})

it('pedido inexistente → 404; datos inválidos → 400', async () => {
  expect((await call('8', { location_id: 3 })).status).toBe(404)
  expect((await call('7', { location_id: 'x' })).status).toBe(400)
})

it('rol sin permiso → 403', async () => {
  getAdminUser.mockResolvedValue({ ...user, role: 'bodega' })
  expect((await call('7', { location_id: 3 })).status).toBe(403)
  expect(reassign).not.toHaveBeenCalled()
})
