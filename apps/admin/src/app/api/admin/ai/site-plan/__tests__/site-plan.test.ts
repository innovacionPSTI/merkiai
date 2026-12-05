/**
 * @jest-environment node
 *
 * HU-224c · plan de sitio: plan del plan, encargo mínimo, filtra existentes y no crea nada.
 */
const mockRun = jest.fn()
const mockEnt = jest.fn()
jest.mock('@/lib/auth', () => ({ getAdminUser: async () => ({ email: 'a@b.co', tenantId: 't1', role: 'admin' }) }))
jest.mock('@/lib/roles', () => ({ userCanAccess: () => true }))
jest.mock('@/lib/admin-db', () => ({ getAdminDb: () => ({}) }))
jest.mock('@/lib/rate-limit', () => ({ rateLimit: () => ({ ok: true, retryAfterSec: 0 }) }))
jest.mock('@/lib/entitlements', () => ({
  getTenantEntitlements: () => mockEnt(), resolveLimit: () => null, LIMITS: {},
  resolveFeature: (e: { features?: Record<string, boolean> }, k: string) => !!e?.features?.[k], FEATURES: { AI_DESIGN: 'ai_design' },
}))
jest.mock('@merkiai/database', () => {
  const pd = jest.requireActual('../../../../../../../../../packages/database/src/providers/ai/page-design')
  return {
    ...pd,
    runAITask: (...a: unknown[]) => mockRun(...a),
    getPages: async () => [{ label: 'Nosotros', slug: 'nosotros' }],
    aiProviderFromEnv: () => ({ name: 'mock' }), createDbAIQuota: () => ({}), logAIEvent: () => undefined,
    listMarkets: async () => [], storeDefaultLocale: () => 'es-CO', getStoreEmailSettings: async () => ({ store_name: 'Demo' }),
    aiEnabledForTenant: async () => true, aiActorHash: () => 'h', insertAIEvent: async () => undefined,
    listRecentAIEvents: async () => [], assessAIAbuse: () => null, logAudit: async () => undefined, safeLog: () => undefined, AI_ABUSE_RULES: { windowMs: 600000, volume: 40 },
  }
})
import { NextRequest } from 'next/server'
import { POST } from '../route'

const req = (b: unknown) => new NextRequest('http://localhost/api/admin/ai/site-plan', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
const env = { ...process.env }
const brief = 'Tienda de cerámica artesanal hecha en taller familiar'
beforeEach(() => { process.env = { ...env, AI_ANTHROPIC_API_KEY: 'k' }; mockRun.mockReset(); mockEnt.mockReset().mockResolvedValue({ entitlements: null }) })
afterAll(() => { process.env = env })

it('plan del comercio sin diseño por IA → 403; encargo corto → 400', async () => {
  mockEnt.mockResolvedValueOnce({ entitlements: { features: {} } })
  expect((await POST(req({ brief }))).status).toBe(403)
  expect((await POST(req({ brief: 'corto' }))).status).toBe(400)
})

it('devuelve el plan sin páginas existentes', async () => {
  mockRun.mockResolvedValueOnce({ ok: true, model: 'm', usage: { inputTokens: 1, outputTokens: 1 }, data: { pages: [{ label: 'Nosotros', purpose: 'x'.repeat(20) }, { label: 'Envíos', purpose: 'x'.repeat(20) }] } })
  const d = await (await POST(req({ brief }))).json()
  expect(d.plan.pages.map((p: { label: string }) => p.label)).toEqual(['Envíos'])
  expect(mockRun.mock.calls[0][1].data[1].text).toBe('Nosotros')
})

it('si todo ya existe → 422', async () => {
  mockRun.mockResolvedValueOnce({ ok: true, model: 'm', usage: { inputTokens: 1, outputTokens: 1 }, data: { pages: [{ label: 'Nosotros', purpose: 'x'.repeat(20) }] } })
  expect((await POST(req({ brief }))).status).toBe(422)
})
