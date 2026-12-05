/**
 * @jest-environment node
 *
 * HU-118 · traducción con IA: permisos, idioma publicado, tope de texto,
 * borrador con marcado restaurado y slug derivado del nombre.
 */
const mockRun = jest.fn()
const mockUser = jest.fn()
jest.mock('@/lib/auth', () => ({ getAdminUser: () => mockUser() }))
jest.mock('@/lib/roles', () => ({ userCanAccess: (u: { allowedSections: string[] }, s: string) => u.allowedSections.includes(s) }))
jest.mock('@/lib/admin-db', () => ({ getAdminDb: () => ({}) }))
jest.mock('@/lib/rate-limit', () => ({ rateLimit: () => ({ ok: true, retryAfterSec: 0 }) }))
jest.mock('@/lib/entitlements', () => ({ getTenantEntitlements: async () => ({ entitlements: null }), resolveLimit: () => null, LIMITS: {} }))
jest.mock('@merkiai/database', () => {
  const tr = jest.requireActual('../../../../../../../../../packages/database/src/providers/ai/translate')
  const { slugifyTranslation } = jest.requireActual('../../../../../../../../../packages/database/src/queries/translations')
  return {
    ...tr, slugifyTranslation,
    runAITask: (...a: unknown[]) => mockRun(...a),
    listMarkets: async () => [], storeDefaultLocale: () => 'es-CO', enabledLocales: () => ['es-CO', 'en-US'],
    getStoreEmailSettings: async () => ({ store_name: 'Demo' }),
    aiEnabledForTenant: async () => true, aiActorHash: () => 'h', insertAIEvent: async () => undefined,
    listRecentAIEvents: async () => [], assessAIAbuse: () => null, logAudit: async () => undefined, safeLog: () => undefined,
    aiProviderFromEnv: () => ({ name: 'mock' }), createDbAIQuota: () => ({}), logAIEvent: () => undefined,
    AI_ABUSE_RULES: { windowMs: 600000, volume: 40 },
  }
})
import { NextRequest } from 'next/server'
import { POST } from '../route'

const req = (b: unknown) => new NextRequest('http://localhost/api/admin/ai/translate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
const env = { ...process.env }
beforeEach(() => {
  process.env = { ...env, AI_ANTHROPIC_API_KEY: 'k' }
  mockRun.mockReset()
  mockUser.mockReset().mockResolvedValue({ email: 'a@b.co', tenantId: 't1', role: 'admin', allowedSections: ['contenido'] })
})
afterAll(() => { process.env = env })

it('403 sin contenido; 400 por tipo, idioma no publicado o idioma base', async () => {
  mockUser.mockResolvedValueOnce({ email: 'a@b.co', tenantId: 't1', allowedSections: ['pedidos'] })
  expect((await POST(req({ type: 'product', locale: 'en-US', fields: { name: 'Taza' } }))).status).toBe(403)
  expect((await POST(req({ type: 'otro', locale: 'en-US', fields: { name: 'Taza' } }))).status).toBe(400)
  expect((await POST(req({ type: 'product', locale: 'fr-FR', fields: { name: 'Taza' } }))).status).toBe(400)
  expect((await POST(req({ type: 'product', locale: 'es-CO', fields: { name: 'Taza' } }))).status).toBe(400)
  expect((await POST(req({ type: 'product', locale: 'en-US', fields: { name: 'x'.repeat(13_000) } }))).status).toBe(400)
  expect(mockRun).not.toHaveBeenCalled()
})

it('devuelve el borrador, ejecuta la tarea translate y deriva el slug', async () => {
  mockRun.mockImplementationOnce(async (_ctx: unknown, task: { validate: (r: unknown) => { ok: boolean; value?: unknown } }) => {
    const v = task.validate({ name: 'Blue mug', description: '⟦0⟧Pretty⟦1⟧' })
    return { ok: true, data: v.value, model: 'm', usage: { inputTokens: 1, outputTokens: 1 } }
  })
  const d = await (await POST(req({ type: 'product', locale: 'en-US', fields: { name: 'Taza azul', description: '<p>Linda</p>', slug: 'taza-azul' } }))).json()
  expect(d).toEqual({ translation: { name: 'Blue mug', description: '<p>Pretty</p>', slug: 'blue-mug' }, model: 'm', aiGenerated: true })
  expect(mockRun.mock.calls[0][1]).toMatchObject({ task: 'translate' })
})

it('falla de la IA → mensaje del motivo', async () => {
  mockRun.mockResolvedValueOnce({ ok: false, reason: 'invalid_output' })
  const r = await POST(req({ type: 'page', locale: 'en-US', fields: { label: 'Nosotros' } }))
  expect(r.status).toBeGreaterThanOrEqual(400)
})
