/**
 * @jest-environment node
 *
 * HU-223 · textos de bloque: permisos, encargo mínimo, tienda con IA apagada,
 * bloque sin textos y sugerencia validada.
 */
const mockRun = jest.fn()
const mockUser = jest.fn()
const mockOn = jest.fn()
jest.mock('@/lib/auth', () => ({ getAdminUser: () => mockUser() }))
jest.mock('@/lib/roles', () => ({ userCanAccess: (u: { allowedSections: string[] }, s: string) => u.allowedSections.includes(s) }))
jest.mock('@/lib/admin-db', () => ({ getAdminDb: () => ({}) }))
jest.mock('@/lib/rate-limit', () => ({ rateLimit: () => ({ ok: true, retryAfterSec: 0 }) }))
jest.mock('@/lib/entitlements', () => ({ getTenantEntitlements: async () => ({ entitlements: null }), resolveLimit: () => null, LIMITS: {} }))
jest.mock('@merkiai/database', () => {
  const tasks = jest.requireActual('../../../../../../../../../packages/database/src/providers/ai/tasks')
  return {
    ...tasks,
    runAITask: (...a: unknown[]) => mockRun(...a),
    aiProviderFromEnv: () => ({ name: 'mock' }), createDbAIQuota: () => ({}), logAIEvent: () => undefined,
    listMarkets: async () => [], storeDefaultLocale: () => 'es-CO', getStoreEmailSettings: async () => ({ store_name: 'Demo' }),
    aiEnabledForTenant: () => mockOn(), aiActorHash: () => 'h', insertAIEvent: async () => undefined,
    listRecentAIEvents: async () => [], assessAIAbuse: () => null, logAudit: async () => undefined, safeLog: () => undefined,
    AI_ABUSE_RULES: { windowMs: 600000, volume: 40 },
  }
})
import { NextRequest } from 'next/server'
import { POST } from '../route'

const req = (b: unknown) => new NextRequest('http://localhost/api/admin/ai/block-copy', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
const env = { ...process.env }
beforeEach(() => {
  process.env = { ...env, AI_ANTHROPIC_API_KEY: 'k' }
  mockRun.mockReset(); mockOn.mockReset().mockResolvedValue(true)
  mockUser.mockReset().mockResolvedValue({ email: 'a@b.co', tenantId: 't1', role: 'admin', allowedSections: ['contenido'] })
})
afterAll(() => { process.env = env })

it('403 sin acceso a contenido; 400 con encargo vacío o bloque sin textos', async () => {
  mockUser.mockResolvedValueOnce({ email: 'a@b.co', tenantId: 't1', allowedSections: ['pedidos'] })
  expect((await POST(req({ sectionType: 'cta', brief: 'Invitar a comprar' }))).status).toBe(403)
  expect((await POST(req({ sectionType: 'cta', brief: 'x' }))).status).toBe(400)
  expect((await POST(req({ sectionType: 'spacer', brief: 'Invitar a comprar' }))).status).toBe(400)
})

it('tienda con IA apagada → 403 store_disabled', async () => {
  mockOn.mockResolvedValueOnce(false)
  const r = await POST(req({ sectionType: 'cta', brief: 'Invitar a comprar' }))
  expect(r.status).toBe(403)
  expect((await r.json()).reason).toBe('store_disabled')
})

it('devuelve la sugerencia de textos y pasa la tarea block_copy', async () => {
  mockRun.mockResolvedValueOnce({ ok: true, data: { title: 'Nuevo verano' }, model: 'm', usage: { inputTokens: 1, outputTokens: 1 } })
  const d = await (await POST(req({ sectionType: 'cta', brief: 'Invitar a la colección', tone: 'premium', current: { title: 'Viejo' } }))).json()
  expect(d).toMatchObject({ suggestion: { title: 'Nuevo verano' }, aiGenerated: true })
  expect(mockRun.mock.calls[0][1]).toMatchObject({ task: 'block_copy' })
})
