/**
 * @jest-environment node
 *
 * HU-137 AC-3 · Reindexado: permisos, sin proveedor, tope y resultado.
 */
const mockUser = jest.fn()
const mockSync = jest.fn()
const mockProvider = jest.fn()
jest.mock('@/lib/auth', () => ({ getAdminUser: () => mockUser() }))
jest.mock('@/lib/roles', () => ({ userCanManageData: (u: { canData: boolean }) => u.canData }))
jest.mock('@/lib/admin-db', () => ({ getAdminDb: () => ({}) }))
jest.mock('@/lib/ai-index', () => ({ embeddingsProvider: () => mockProvider(), syncProductIndexNow: (...a: unknown[]) => mockSync(...a) }))
jest.mock('@merkiai/database', () => ({ getEmbeddingCoverage: async () => ({ indexed: 4, otherModel: 1 }) }))

import { GET, POST } from '../route'
import { __resetRateLimit } from '@/lib/rate-limit'

beforeEach(() => {
  __resetRateLimit()
  mockUser.mockReset().mockResolvedValue({ tenantId: 't1', canData: true })
  mockSync.mockReset().mockResolvedValue({ indexed: 2, skipped: 3, failed: 0, tokens: 10 })
  mockProvider.mockReset().mockReturnValue({ model: 'voyage-4' })
})

it('GET informa si está configurado y la cobertura', async () => {
  expect(await (await GET()).json()).toEqual({ configured: true, model: 'voyage-4', indexed: 4, otherModel: 1 })
  mockProvider.mockReturnValueOnce(null)
  expect(await (await GET()).json()).toEqual({ configured: false })
})

it('POST exige permiso de datos y proveedor', async () => {
  mockUser.mockResolvedValueOnce({ tenantId: 't1', canData: false })
  expect((await POST()).status).toBe(403)
  mockProvider.mockReturnValueOnce(null)
  expect((await POST()).status).toBe(503)
})

it('POST reindexa la tienda del usuario con tope de 3 cada 10 min', async () => {
  const r = await POST()
  expect(await r.json()).toMatchObject({ indexed: 2, skipped: 3 })
  expect(mockSync).toHaveBeenCalledWith('t1')
  await POST(); await POST()
  expect((await POST()).status).toBe(429)
})
