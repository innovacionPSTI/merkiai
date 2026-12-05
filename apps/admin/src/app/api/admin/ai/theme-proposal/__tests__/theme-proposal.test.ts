/**
 * @jest-environment node
 *
 * HU-224b · propuesta de tema: rol, plan, no guarda, contraste corregido.
 */
const mockRun = jest.fn()
const mockUser = jest.fn()
const mockEnt = jest.fn()
jest.mock('@/lib/auth', () => ({ getAdminUser: () => mockUser() }))
jest.mock('@/lib/admin-db', () => ({ getAdminDb: () => ({}) }))
jest.mock('@/lib/rate-limit', () => ({ rateLimit: () => ({ ok: true, retryAfterSec: 0 }) }))
jest.mock('@/lib/entitlements', () => ({
  getTenantEntitlements: () => mockEnt(), resolveLimit: () => null, LIMITS: {},
  resolveFeature: (e: { features?: Record<string, boolean> }, k: string) => !!e?.features?.[k], FEATURES: { AI_DESIGN: 'ai_design' },
}))
jest.mock('@merkiai/database', () => {
  const ap = jest.requireActual('../../../../../../../../../packages/database/src/providers/ai/appearance')
  return {
    ...ap,
    runAITask: (...a: unknown[]) => mockRun(...a),
    getActiveTheme: async () => ({ color_primary: '#614A2A', color_cream: '#FFF0D1', color_text: '#2D1A0A', font_display: 'cormorant', font_body: 'dm-sans' }),
    aiProviderFromEnv: () => ({ name: 'mock' }), createDbAIQuota: () => ({}), logAIEvent: () => undefined,
    listMarkets: async () => [], storeDefaultLocale: () => 'es-CO', getStoreEmailSettings: async () => ({ store_name: 'Demo' }),
    aiEnabledForTenant: async () => true, aiActorHash: () => 'h', insertAIEvent: async () => undefined,
    listRecentAIEvents: async () => [], assessAIAbuse: () => null, logAudit: async () => undefined, safeLog: () => undefined, AI_ABUSE_RULES: { windowMs: 600000, volume: 40 },
  }
})
import { NextRequest } from 'next/server'
import { POST } from '../route'

const req = (b: unknown) => new NextRequest('http://localhost/api/admin/ai/theme-proposal', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
const env = { ...process.env }
const raw = { name: 'Bosque', rationale: 'Verde', color_primary: '#A8D5BA', color_dark: '#1F4A36', color_cream: '#F4F8F3', color_cream_warm: '#EAF2E8', color_yellow: '#DDEFC9', color_yellow_pale: '#F1F8E8', color_text: '#1B2620', color_price: '#2F6B4F', font_display: 'lora', font_body: 'inter' }
beforeEach(() => {
  process.env = { ...env, AI_ANTHROPIC_API_KEY: 'k' }
  mockRun.mockReset(); mockEnt.mockReset().mockResolvedValue({ entitlements: null })
  mockUser.mockReset().mockResolvedValue({ email: 'a@b.co', tenantId: 't1', role: 'admin' })
})
afterAll(() => { process.env = env })

it('rol y plan', async () => {
  mockUser.mockResolvedValueOnce({ email: 'a@b.co', tenantId: 't1', role: 'vendedor' })
  expect((await POST(req({ brief: 'más verde' }))).status).toBe(403)
  mockEnt.mockResolvedValueOnce({ entitlements: { features: { ai_design: false } } })
  expect((await POST(req({ brief: 'más verde' }))).status).toBe(403)
})

it('devuelve propuesta con contraste corregido (no guarda nada)', async () => {
  mockRun.mockResolvedValueOnce({ ok: true, data: raw, model: 'm', usage: { inputTokens: 1, outputTokens: 1 } })
  const d = await (await POST(req({ brief: 'más minimalista y verde' }))).json()
  expect(d.proposal).toMatchObject({ name: 'Bosque', font_display: 'lora', font_body: 'inter' })
  expect(d.proposal.adjusted).toContain('color_primary')
  expect(mockRun.mock.calls[0][1].data.map((x: { label: string }) => x.label)).toEqual(['descripcion', 'tema_actual'])
})

it('colores inválidos → 502 sin propuesta', async () => {
  mockRun.mockResolvedValueOnce({ ok: true, data: { ...raw, color_text: 'negro' }, model: 'm', usage: { inputTokens: 1, outputTokens: 1 } })
  expect((await POST(req({ brief: 'más verde' }))).status).toBe(502)
})
