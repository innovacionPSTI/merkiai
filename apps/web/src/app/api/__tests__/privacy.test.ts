/**
 * @jest-environment node
 *
 * HU-151 · /api/account/privacy: solo el propio usuario, confirmación explícita,
 * supresión + auditoría + baja del usuario de acceso.
 */
const userDelete = jest.fn(async () => undefined)
const mockUser = { id: 'u1', primaryEmail: 'ana@example.com', displayName: 'Ana', delete: userDelete }
const getUser = jest.fn(async () => mockUser as typeof mockUser | null)
jest.mock('@/stack', () => ({ stackServerApp: { getUser: () => getUser() } }))
jest.mock('@/lib/tenant-context', () => ({ resolveTenant: jest.fn(async () => ({ tenantId: 't1' })) }))
jest.mock('@/lib/machine-db', () => ({ getMachineDb: () => ({}) }))
jest.mock('@merkiai/database', () => ({
  ...jest.requireActual('@merkiai/database/testing').realDataFns(),
  ensureCustomer: jest.fn(async () => ({ id: 'c1' })),
  exportCustomerData: jest.fn(async () => ({ kind: 'merkiai.customer-data', customer: { id: 'c1' } })),
  eraseCustomerData: jest.fn(async () => [{ step: 'customer', ok: true }]),
  logAudit: jest.fn(async () => undefined),
}))
import { NextRequest } from 'next/server'
import { GET, POST } from '../account/privacy/route'
import { eraseCustomerData, logAudit } from '@merkiai/database'

const post = (body: object) => POST(new NextRequest('http://localhost/api/account/privacy', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }))

beforeEach(() => { jest.clearAllMocks(); getUser.mockResolvedValue(mockUser) })

it('sin sesión → 401', async () => {
  getUser.mockResolvedValue(null)
  expect((await GET()).status).toBe(401)
  expect((await post({ confirm: 'ELIMINAR' })).status).toBe(401)
})

it('exportar descarga JSON y queda en auditoría', async () => {
  const res = await GET()
  expect(res.headers.get('content-disposition')).toMatch(/attachment; filename="mis-datos-/)
  expect(JSON.parse(await res.text()).kind).toBe('merkiai.customer-data')
  expect(logAudit).toHaveBeenCalledWith({}, expect.objectContaining({ action: 'privacy.export' }))
})

it('borrar exige confirmación escrita', async () => {
  expect((await post({ confirm: 'si' })).status).toBe(400)
  expect(eraseCustomerData).not.toHaveBeenCalled()
})

it('borrar: suprime, audita sin correo y elimina el usuario de acceso', async () => {
  const res = await post({ confirm: 'eliminar' })
  expect(res.status).toBe(200)
  expect(eraseCustomerData).toHaveBeenCalledWith({}, 'c1', 'ana@example.com')
  expect(logAudit).toHaveBeenCalledWith({}, expect.objectContaining({ action: 'privacy.erase', actorEmail: null }))
  expect(userDelete).toHaveBeenCalled()
})
