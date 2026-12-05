/**
 * @jest-environment node
 *
 * HU-138a · /api/assistant: solo con asistente activo, límite por IP, respuesta
 * anclada con precios de la base y respaldo de búsqueda si la IA falla.
 */
const mockRun = jest.fn()
const mockConfig = jest.fn()
const mockRate = jest.fn()
jest.mock('@/lib/machine-db', () => ({ getMachineDb: () => ({}) }))
jest.mock('@/lib/tenant-db', () => ({ getRequestCatalogDb: async () => ({}) }))
jest.mock('@/lib/tenant-context', () => ({ resolveTenant: async () => ({ tenantId: 't1', entitlements: null }) }))
jest.mock('@/lib/request-pricing', () => ({ getApiPricing: async () => ({ converting: true, currency: 'USD' }) }))
jest.mock('@/lib/semantic-search', () => ({ semanticProductIds: async () => [] }))
jest.mock('@merkiai/database', () => ({
  runAssistant: (...a: unknown[]) => mockRun(...a),
  sanitizeHistory: (h: unknown) => (Array.isArray(h) ? h : []),
  aiActorHash: () => 'h',
  checkRateLimit: (...a: unknown[]) => mockRate(...a),
  getStoreConfig: () => mockConfig(),
  recentViewedProductIds: async () => [],
  isValidSessionId: () => false,
  localizeProductPrices: (rows: unknown[]) => rows,
  priceIn: (_c: unknown, i: { basePrice: number; variantId?: number }) => (i.variantId === 3 ? null : i.basePrice * 2),
  aiProviderFromEnv: () => ({ name: 'mock' }), createDbAIQuota: () => ({}), logAIEvent: () => undefined,
  insertAIEvent: async () => undefined, listRecentAIEvents: async () => [], assessAIAbuse: () => null, safeLog: () => undefined,
  AI_ABUSE_RULES: { windowMs: 600000, volume: 40 },
}))
import { NextRequest } from 'next/server'
import { POST } from '../route'
import { assistantEnabled } from '@/lib/assistant-server'

const env = { ...process.env }
const req = (body: unknown) => new NextRequest('https://tienda.test/api/assistant', { method: 'POST', body: JSON.stringify(body), headers: { 'x-forwarded-for': '1.2.3.4' } })
const card = { id: 10, slug: 'chaqueta', name: 'Chaqueta', imageUrl: null, minPrice: 200, inStock: true }

beforeEach(() => {
  process.env = { ...env, AI_ANTHROPIC_API_KEY: 'k' }
  mockRun.mockReset(); mockConfig.mockReset().mockResolvedValue({ ai_enabled: true, assistant_enabled: true, store_name: 'Demo' }); mockRate.mockReset().mockResolvedValue({ allowed: true })
})
afterAll(() => { process.env = env })

it('assistantEnabled: llave + IA de la tienda + asistente activo + plan', () => {
  expect(assistantEnabled({ ai_enabled: true, assistant_enabled: true }, null, { AI_ANTHROPIC_API_KEY: 'k' })).toBe(true)
  expect(assistantEnabled({ ai_enabled: true, assistant_enabled: true }, null, {})).toBe(false)
  expect(assistantEnabled({ ai_enabled: false, assistant_enabled: true }, null, { AI_ANTHROPIC_API_KEY: 'k' })).toBe(false)
  expect(assistantEnabled({ ai_enabled: true }, null, { AI_ANTHROPIC_API_KEY: 'k' })).toBe(false)
  expect(assistantEnabled({ ai_enabled: true, assistant_enabled: true }, { features: {}, limits: { ai_generations_month: 0 } } as never, { AI_ANTHROPIC_API_KEY: 'k' })).toBe(false)
})

it('404 si la tienda no activó el asistente; 429 si supera el límite', async () => {
  mockConfig.mockResolvedValueOnce({ ai_enabled: true, assistant_enabled: false })
  expect((await POST(req({ message: 'hola' }))).status).toBe(404)
  mockRate.mockResolvedValueOnce({ allowed: false })
  expect((await POST(req({ message: 'hola' }))).status).toBe(429)
  expect(mockRun).not.toHaveBeenCalled()
})

it('respuesta anclada: tarjetas con precio y stock de la base; contexto del servidor', async () => {
  mockRun.mockResolvedValueOnce({ ok: true, answer: 'La chaqueta abriga.', followUp: null, products: [card] })
  const d = await (await POST(req({ message: 'algo para el frío', locale: 'en-US' }))).json()
  expect(d).toMatchObject({ ok: true, ai: true, products: [{ id: 10, min_price: 200, in_stock: true }] })
  const [, toolCtx, , request] = mockRun.mock.calls[0]
  expect(toolCtx).toMatchObject({ tenantId: 't1', role: 'buyer' })
  expect(request).toMatchObject({ locale: 'en-US', storeName: 'Demo' })
})

it('respaldo: si la IA falla devuelve productos y enlace al buscador', async () => {
  mockRun.mockResolvedValueOnce({ ok: false, reason: 'provider_error', products: [card] })
  const d = await (await POST(req({ message: 'chaqueta roja' }))).json()
  expect(d).toMatchObject({ ok: false, fallback: true, reason: 'unavailable', searchUrl: '/shop?q=chaqueta%20roja' })
})

it('HU-138b · acción de carrito con precios de la moneda de la visita; variantes sin precio se quitan', async () => {
  mockRun.mockResolvedValueOnce({ ok: true, answer: 'Listo.', followUp: null, products: [card], action: {
    type: 'add_to_cart', productId: 10, slug: 'chaqueta', name: 'Chaqueta', imageUrl: null, allowBackorder: false, quantity: 1, suggestedVariantId: 3,
    variants: [{ id: 2, label: 'M', price: 100, stock: 2, available: true }, { id: 3, label: 'L', price: 100, stock: 2, available: true }] } })
  const d = await (await POST(req({ message: 'agrega la chaqueta' }))).json()
  expect(d.action).toMatchObject({ type: 'add_to_cart', currency: 'USD', suggestedVariantId: null, variants: [{ id: 2, price: 200 }] })
  expect(d.action.variants).toHaveLength(1)
})
