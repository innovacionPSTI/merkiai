/**
 * @jest-environment node
 *
 * HU-530 · GET /api/admin/search — solo usuarios del panel; cada tipo de
 * resultado según las secciones del usuario.
 */
import { NextRequest } from 'next/server'

const getAdminUser = jest.fn()
const search = jest.fn(async (..._a: unknown[]) => ({ orders: [], customers: [], products: [] }))
jest.mock('@/lib/auth', () => ({ getAdminUser: () => getAdminUser() }))
jest.mock('@/lib/admin-db', () => ({ getAdminDb: () => ({}) }))
jest.mock('@merkiai/database', () => ({ adminQuickSearch: (...a: unknown[]) => search(...a) }))

import { GET } from '../route'

const get = (q: string) => GET(new NextRequest(`http://localhost/api/admin/search?q=${encodeURIComponent(q)}`))

beforeEach(() => jest.clearAllMocks())

it('sin sesión → 401', async () => {
  getAdminUser.mockResolvedValue(null)
  expect((await get('ana')).status).toBe(401)
  expect(search).not.toHaveBeenCalled()
})

it('admin busca en todo', async () => {
  getAdminUser.mockResolvedValue({ role: 'admin', tenantId: 't1' })
  expect((await get('MK-1')).status).toBe(200)
  expect(search).toHaveBeenCalledWith({}, 't1', 'MK-1', { orders: true, customers: true, products: true })
})

it('rol con secciones acotadas no ve clientes', async () => {
  getAdminUser.mockResolvedValue({ role: 'vendedor', tenantId: 't1', allowedSections: ['dashboard', 'pedidos', 'productos'] })
  await get('ana')
  expect(search).toHaveBeenCalledWith({}, 't1', 'ana', { orders: true, customers: false, products: true })
})
