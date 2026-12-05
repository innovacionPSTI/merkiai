/**
 * @jest-environment node
 *
 * HU-136 · /api/behavior: sin consentimiento de analítica no se guarda nada;
 * con consentimiento crea la sesión anónima y valida los eventos.
 */
const mockRecord = jest.fn()
const mockPurchase = jest.fn()
jest.mock('@/lib/machine-db', () => ({ getMachineDb: () => ({}) }))
jest.mock('@/lib/tenant-context', () => ({ resolveTenant: async () => ({ tenantId: 't1' }) }))
jest.mock('@/stack', () => ({ stackServerApp: { getUser: async () => null } }))
jest.mock('@merkiai/database', () => {
  const real = jest.requireActual('../../../../../../../packages/database/src/queries/behavior')
  return {
    sanitizeBehaviorEvent: real.sanitizeBehaviorEvent, isValidSessionId: real.isValidSessionId, MAX_EVENTS_PER_BATCH: 10,
    recordBehaviorEvents: (...a: unknown[]) => mockRecord(...a),
    recordPurchaseEvents: (...a: unknown[]) => mockPurchase(...a),
    findCustomerIdByStackId: async () => null,
  }
})
import { NextRequest } from 'next/server'
import { POST } from '../route'
import { makeConsent, serializeConsent } from '@/lib/consent'

const consent = (analytics: boolean) => `mk_consent=${serializeConsent(makeConsent({ analytics, marketing: false }))}`
const req = (body: unknown, cookie: string) => new NextRequest('https://tienda.test/api/behavior', { method: 'POST', body: JSON.stringify(body), headers: { cookie } })

beforeEach(() => { mockRecord.mockReset(); mockPurchase.mockReset() })

it('sin consentimiento de analítica: 204 y nada guardado ni cookie', async () => {
  const r = await POST(req({ events: [{ type: 'view', productId: 1 }] }, consent(false)))
  expect(r.status).toBe(204)
  expect(r.headers.get('set-cookie')).toBeNull()
  expect(mockRecord).not.toHaveBeenCalled()
  await POST(req({ events: [{ type: 'view', productId: 1 }] }, ''))
  expect(mockRecord).not.toHaveBeenCalled()
})

it('con consentimiento: crea mk_sid (httpOnly) y guarda solo eventos válidos', async () => {
  const r = await POST(req({ events: [{ type: 'view', productId: 1 }, { type: 'purchase', productId: 2 }, { type: 'search', query: 'ana@x.co' }] }, consent(true)))
  expect(r.headers.get('set-cookie')).toMatch(/mk_sid=[A-Za-z0-9_-]{20,}; Path=\/; Max-Age=\d+; HttpOnly; SameSite=Lax; Secure/)
  const [, tenant, sid, customer, events] = mockRecord.mock.calls[0]
  expect(tenant).toBe('t1'); expect(customer).toBeNull(); expect(sid).toMatch(/^[A-Za-z0-9_-]{20,}$/)
  expect(events).toEqual([{ type: 'view', productId: 1, categoryId: null, quantity: null }])
})

it('compra: la delega al servidor con el número de pedido y reutiliza la sesión', async () => {
  const sid = 'a'.repeat(24)
  const r = await POST(req({ purchase: 'ORD-123' }, `${consent(true)}; mk_sid=${sid}`))
  expect(r.headers.get('set-cookie')).toBeNull()
  expect(mockPurchase).toHaveBeenCalledWith({}, 't1', sid, 'ORD-123')
})
