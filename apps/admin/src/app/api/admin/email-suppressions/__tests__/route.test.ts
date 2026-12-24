/**
 * @jest-environment node
 *
 * HU-161 · lista de supresión desde el panel.
 */
import { NextRequest } from 'next/server'

const mockAdd = jest.fn()
const mockRemove = jest.fn()
const mockAudit = jest.fn(async () => undefined)
let mockUser: any = { tenantId: 't1', email: 'admin@x.co', role: 'admin' }
jest.mock('@/lib/auth', () => ({ getAdminUser: async () => mockUser }))
jest.mock('@/lib/admin-db', () => ({ getAdminDb: () => ({}) }))
jest.mock('@/lib/roles', () => ({ userCanManageData: (u: { role: string }) => u.role === 'admin' }))
jest.mock('@merkiai/database', () => ({
  listSuppressions: async () => ({ rows: [{ id: 1, email: 'a@x.co' }], missing: false }),
  addSuppression: (...a: unknown[]) => mockAdd(...a),
  removeSuppression: (...a: unknown[]) => mockRemove(...a),
  normalizeSuppressedEmail: jest.requireActual('../../../../../../../../packages/database/src/lib/email-suppression').normalizeSuppressedEmail,
  logAudit: (...a: unknown[]) => mockAudit(...a),
}))

import { GET, POST, DELETE } from '../route'

beforeEach(() => { jest.clearAllMocks(); mockUser = { tenantId: 't1', email: 'admin@x.co', role: 'admin' } })

it('lista, agrega (normalizada, manual) y quita con auditoría', async () => {
  expect((await (await GET(new NextRequest('http://x?q=a') as any)).json()).rows).toHaveLength(1)
  expect((await POST(new NextRequest('http://x', { method: 'POST', body: JSON.stringify({ email: 'nope' }) }) as any)).status).toBe(400)
  expect((await POST(new NextRequest('http://x', { method: 'POST', body: JSON.stringify({ email: ' B@X.co ' }) }) as any)).status).toBe(201)
  expect(mockAdd).toHaveBeenCalledWith({}, 't1', expect.objectContaining({ email: 'b@x.co', reason: 'manual', source: 'manual' }))
  expect((await DELETE(new NextRequest('http://x?id=3', { method: 'DELETE' }) as any)).status).toBe(200)
  expect(mockRemove).toHaveBeenCalledWith({}, 't1', 3)
  expect(mockAudit.mock.calls.map((c: any[]) => c[1].action)).toEqual(['email.suppress', 'email.unsuppress'])
})

it('sin permiso de datos → 403', async () => {
  mockUser = { tenantId: 't1', email: 'v@x.co', role: 'vendedor' }
  expect((await POST(new NextRequest('http://x', { method: 'POST', body: JSON.stringify({ email: 'b@x.co' }) }) as any)).status).toBe(403)
  expect(mockAdd).not.toHaveBeenCalled()
})
