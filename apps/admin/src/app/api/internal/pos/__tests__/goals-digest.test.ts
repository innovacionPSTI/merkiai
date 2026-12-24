/**
 * @jest-environment node
 *
 * HU-526 · barrido diario del resumen de metas: decide, envía y marca.
 */
import { NextRequest } from 'next/server'

const mockSendDigest = jest.fn()
const mockMark = jest.fn()
let mockState: Record<string, { enabled: boolean; sentAt: string | null }> = {}
jest.mock('@/lib/internal-route', () => ({ withInternalAuth: (h: unknown) => h }))
jest.mock('@/lib/admin-db', () => ({ getAdminDb: (t: string) => ({ t }) }))
jest.mock('@/lib/internal-tenants', () => ({ verifiedDedicatedTenants: async () => ['ded'] }))
jest.mock('@/lib/pos-goals-digest', () => ({ sendGoalsDigest: (...a: unknown[]) => mockSendDigest(...a) }))
jest.mock('@merkiai/database', () => ({
  createServerClient: () => ({}),
  listTenantsWithGoalsDigest: async () => ['a', 'b'],
  getGoalsDigestState: async (_db: unknown, t: string) => mockState[t] ?? { enabled: false, sentAt: null },
  markGoalsDigestSent: (...a: unknown[]) => mockMark(...a),
  safeLog: jest.fn(),
}))
jest.mock('@merkiai/database/pos', () => jest.requireActual('../../../../../../../../packages/database/src/pos/domain'))

import { POST } from '../goals-digest/route'

beforeEach(() => { jest.clearAllMocks(); jest.useFakeTimers().setSystemTime(new Date('2026-12-14T17:00:00Z')) }) // lunes
afterEach(() => jest.useRealTimers())

it('envía a las tiendas a las que les toca y marca la fecha', async () => {
  mockState = { a: { enabled: true, sentAt: '2026-12-07T17:00:00Z' }, b: { enabled: true, sentAt: '2026-12-14T12:00:00Z' }, ded: { enabled: true, sentAt: null } }
  mockSendDigest.mockResolvedValue({ advisors: 2, supervisors: 1, skipped: null, errors: 0 })
  const r = await (POST as unknown as (req: NextRequest) => Promise<Response>)(new NextRequest('http://x', { method: 'POST', body: '{}' }))
  const d = await r.json()
  expect(d).toMatchObject({ tenants: 3, sent: 2, advisors: 4, supervisors: 2 })
  expect(mockSendDigest.mock.calls.map((c) => c[1])).toEqual(['a', 'ded'])
  expect(mockSendDigest).toHaveBeenCalledWith({ t: 'a' }, 'a', '2026-12', false)
  expect(mockMark).toHaveBeenCalledTimes(2)
})

it('si la tienda no tiene correo no marca (reintenta mañana)', async () => {
  mockState = { a: { enabled: true, sentAt: null } }
  mockSendDigest.mockResolvedValue({ advisors: 0, supervisors: 0, skipped: 'sin correo', errors: 0 })
  await (POST as unknown as (req: NextRequest) => Promise<Response>)(new NextRequest('http://x', { method: 'POST', body: '{}' }))
  expect(mockMark).not.toHaveBeenCalled()
})
