/**
 * @jest-environment node
 *
 * HU-224a · página en borrador con IA: función del plan, encargo mínimo,
 * importación como borrador con slug libre y auditoría.
 */
const mockRun = jest.fn()
const mockImport = jest.fn()
const mockAudit = jest.fn()
const mockEnt = jest.fn()
jest.mock('@/lib/auth', () => ({ getAdminUser: async () => ({ email: 'a@b.co', tenantId: 't1', role: 'admin', allowedSections: ['contenido'] }) }))
jest.mock('@/lib/roles', () => ({ userCanAccess: () => true }))
jest.mock('@/lib/admin-db', () => ({ getAdminDb: () => ({}) }))
jest.mock('@/lib/page-revisions', () => ({ recordPageRevision: async () => undefined }))
jest.mock('@/lib/rate-limit', () => ({ rateLimit: () => ({ ok: true, retryAfterSec: 0 }) }))
jest.mock('@/lib/entitlements', () => ({
  getTenantEntitlements: () => mockEnt(), resolveLimit: () => null, LIMITS: {},
  resolveFeature: (e: { features?: Record<string, boolean> }, k: string) => !!e?.features?.[k], FEATURES: { AI_DESIGN: 'ai_design' },
}))
jest.mock('@merkiai/database', () => {
  const pd = jest.requireActual('../../../../../../../../../packages/database/src/providers/ai/page-design')
  const tasks = jest.requireActual('../../../../../../../../../packages/database/src/providers/ai/tasks')
  return {
    ...pd, PRODUCT_COPY_TONES: tasks.PRODUCT_COPY_TONES,
    storeContentFlags: async () => ({ hasProducts: true, hasBlog: false }),
    runAITask: (...a: unknown[]) => mockRun(...a),
    importPagePackage: (...a: unknown[]) => mockImport(...a),
    logAudit: (...a: unknown[]) => mockAudit(...a),
    aiProviderFromEnv: () => ({ name: 'mock' }), createDbAIQuota: () => ({}), logAIEvent: () => undefined,
    listMarkets: async () => [], storeDefaultLocale: () => 'es-CO', getStoreEmailSettings: async () => ({ store_name: 'Demo' }),
    aiEnabledForTenant: async () => true, aiActorHash: () => 'h', insertAIEvent: async () => undefined,
    listRecentAIEvents: async () => [], assessAIAbuse: () => null, safeLog: () => undefined, AI_ABUSE_RULES: { windowMs: 600000, volume: 40 },
  }
})
import { NextRequest } from 'next/server'
import { POST } from '../route'

const req = (b: unknown) => new NextRequest('http://localhost/api/admin/ai/page-draft', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
const env = { ...process.env }
const draft = { page_label: 'Nosotros', sections: [{ type: 'text', title: 'Quiénes somos', body: 'Taller familiar.' }, { type: 'faq', title: 'Preguntas', items: [{ question: '¿Envíos?', answer: 'Sí.' }] }] }
beforeEach(() => {
  process.env = { ...env, AI_ANTHROPIC_API_KEY: 'k' }
  ;[mockRun, mockImport, mockAudit].forEach((m) => m.mockReset())
  mockEnt.mockReset().mockResolvedValue({ entitlements: null })
})
afterAll(() => { process.env = env })

it('el plan debe incluir «Diseño por IA»; encargo mínimo', async () => {
  mockEnt.mockResolvedValueOnce({ entitlements: { features: { ai_design: false } } })
  expect((await POST(req({ brief: 'Página nosotros de mi tienda de cerámica' }))).status).toBe(403)
  expect((await POST(req({ brief: 'corto' }))).status).toBe(400)
  expect(mockRun).not.toHaveBeenCalled()
})

it('crea la página en borrador con slug libre (reintenta si existe) y audita', async () => {
  mockRun.mockResolvedValueOnce({ ok: true, data: draft, model: 'm', usage: { inputTokens: 1, outputTokens: 1 } })
  mockImport.mockRejectedValueOnce(new Error('duplicate key value')).mockImplementationOnce(async (_pkg, _db, o) => ({ key: o.key }))
  const r = await POST(req({ brief: 'Página nosotros de mi tienda de cerámica artesanal', tone: 'cercano' }))
  expect(r.status).toBe(201)
  expect(await r.json()).toMatchObject({ page: { key: 'nosotros-2', slug: 'nosotros-2', label: 'Nosotros' }, sections: 2 })
  const pkg = mockImport.mock.calls[1][0]
  expect(pkg.sections.map((s: { section_type: string }) => s.section_type)).toEqual(['text', 'faq'])
  expect(mockRun.mock.calls[0][1]).toMatchObject({ task: 'site_design' })
  expect(mockAudit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'ai.page_draft' }))
})

it('si la IA falla no crea nada', async () => {
  mockRun.mockResolvedValueOnce({ ok: false, reason: 'invalid_output' })
  expect((await POST(req({ brief: 'Página nosotros de mi tienda de cerámica' }))).status).toBe(502)
  expect(mockImport).not.toHaveBeenCalled()
})
