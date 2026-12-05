/**
 * @jest-environment node
 *
 * HU-142 · resumen con IA: rol, mínimo de pedidos y datos agregados al modelo.
 */
const mockRun = jest.fn()
const mockPatterns = jest.fn()
const mockUser = jest.fn()
jest.mock('@/lib/auth', () => ({ getAdminUser: () => mockUser() }))
jest.mock('@/lib/roles', () => ({ userCanAccess: (u: { allowedSections: string[] }, s: string) => u.allowedSections.includes(s) }))
jest.mock('@/lib/admin-db', () => ({ getAdminDb: () => ({}) }))
jest.mock('@/lib/rate-limit', () => ({ rateLimit: () => ({ ok: true, retryAfterSec: 0 }) }))
jest.mock('@/lib/entitlements', () => ({ getTenantEntitlements: async () => ({ entitlements: null }), resolveLimit: () => null, LIMITS: {} }))
jest.mock('@merkiai/database', () => {
  const tasks = jest.requireActual('../../../../../../../../../packages/database/src/providers/ai/tasks')
  return {
    ...tasks, runAITask: (...a: unknown[]) => mockRun(...a), getPurchasePatterns: () => mockPatterns(),
    aiProviderFromEnv: () => ({ name: 'mock' }), createDbAIQuota: () => ({}), logAIEvent: () => undefined,
    listMarkets: async () => [], storeDefaultLocale: () => 'es-CO', getStoreEmailSettings: async () => ({ store_name: 'Demo' }),
    aiEnabledForTenant: async () => true, aiActorHash: () => 'h', insertAIEvent: async () => undefined,
    listRecentAIEvents: async () => [], assessAIAbuse: () => null, logAudit: async () => undefined, safeLog: () => undefined, AI_ABUSE_RULES: { windowMs: 600000, volume: 40 },
  }
})
import { NextRequest } from 'next/server'
import { POST } from '../route'

const req = (b: unknown) => new NextRequest('http://localhost/api/admin/ai/insights', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
const env = { ...process.env }
const patterns = (orders: number) => ({ days: 90, orders, coPurchases: [], funnel: [], byWeekday: Array(7).fill(0), byHour: Array(24).fill(0), weekly: [], cartSessions: 0, abandonedSessions: 0, abandonmentRate: 0 })
beforeEach(() => {
  process.env = { ...env, AI_ANTHROPIC_API_KEY: 'k' }
  mockRun.mockReset(); mockPatterns.mockReset()
  mockUser.mockReset().mockResolvedValue({ email: 'a@b.co', tenantId: 't1', role: 'admin', allowedSections: ['pedidos'] })
})
afterAll(() => { process.env = env })

it('sin acceso a ventas → 403; pocos pedidos → 422 sin llamar a la IA', async () => {
  mockUser.mockResolvedValueOnce({ email: 'a@b.co', tenantId: 't1', allowedSections: ['contenido'] })
  expect((await POST(req({ days: 90 }))).status).toBe(403)
  mockPatterns.mockResolvedValueOnce(patterns(3))
  expect((await POST(req({ days: 90 }))).status).toBe(422)
  expect(mockRun).not.toHaveBeenCalled()
})

it('resumen con tarea insights y solo datos agregados', async () => {
  mockPatterns.mockResolvedValueOnce(patterns(40))
  mockRun.mockResolvedValueOnce({ ok: true, model: 'm', usage: { inputTokens: 1, outputTokens: 1 }, data: { headline: 'H', findings: ['f'], actions: ['a'] } })
  const d = await (await POST(req({ days: 30 }))).json()
  expect(d.summary).toEqual({ headline: 'H', findings: ['f'], actions: ['a'] })
  const task = mockRun.mock.calls[0][1]
  expect(task.task).toBe('insights')
  expect(task.data).toHaveLength(1)
  expect(JSON.parse(task.data[0].text).pedidos).toBe(40)
})
