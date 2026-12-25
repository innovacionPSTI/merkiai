/**
 * @jest-environment node
 *
 * HU-527 · /api/account/communications: solo el propio usuario; boletín sincronizado
 * con newsletter_subscribers; WhatsApp/SMS solo si la tienda tiene el canal y el plan lo incluye.
 */
const mockUser = { id: 'u1', primaryEmail: 'Ana@Example.com' }
const getUser = jest.fn(async () => mockUser as typeof mockUser | null)
const resolveTenant = jest.fn(async () => ({ tenantId: 't1', entitlements: null as unknown }))
jest.mock('@/stack', () => ({ stackServerApp: { getUser: () => getUser() } }))
jest.mock('@/lib/tenant-context', () => ({ resolveTenant: () => resolveTenant() }))
jest.mock('@/lib/machine-db', () => ({ getMachineDb: () => ({}) }))
const channel = jest.fn(async () => 'whatsapp' as 'whatsapp' | null)
const record = jest.fn(async () => true)
const subscribe = jest.fn(async () => ({ wasAlreadyActive: false }))
const unsubscribe = jest.fn(async () => 'ana@example.com')
jest.mock('@merkiai/database', () => ({
  ...jest.requireActual('@merkiai/database/testing').realDataFns(),
  getActiveMessagingChannel: () => channel(),
  getCustomerConsents: jest.fn(async () => ({ history: [], current: { newsletter: null, whatsapp: { granted: true, source: 'checkout', at: '2026-12-01' }, sms: null }, missing: false })),
  isNewsletterActive: jest.fn(async () => true),
  recordConsent: (...a: unknown[]) => record(...(a as [])),
  subscribeNewsletter: (...a: unknown[]) => subscribe(...(a as [])),
  unsubscribeNewsletter: (...a: unknown[]) => unsubscribe(...(a as [])),
  syncMarketingContact: jest.fn(async () => true),
  unsubscribeMarketingContact: jest.fn(async () => true),
}))
import { NextRequest } from 'next/server'
import { GET, PUT } from '../account/communications/route'

const put = (body: object) => PUT(new NextRequest('http://localhost/api/account/communications', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }))

beforeEach(() => { jest.clearAllMocks(); getUser.mockResolvedValue(mockUser); channel.mockResolvedValue('whatsapp'); resolveTenant.mockResolvedValue({ tenantId: 't1', entitlements: null }) })

it('sin sesión → 401', async () => {
  getUser.mockResolvedValue(null)
  expect((await GET()).status).toBe(401)
  expect((await put({ channel: 'newsletter', granted: true })).status).toBe(401)
})

it('lista boletín y el canal activo de la tienda', async () => {
  const d = await (await GET()).json()
  expect(d.channels).toEqual([
    { channel: 'newsletter', granted: true, at: null },
    { channel: 'whatsapp', granted: true, at: '2026-12-01' },
  ])
})

it('si el plan apaga WhatsApp y SMS, el canal no aparece ni se puede cambiar', async () => {
  resolveTenant.mockResolvedValue({ tenantId: 't1', entitlements: { features: { mensajeria: false }, limits: {} } })
  const d = await (await GET()).json()
  expect(d.channels.map((c: { channel: string }) => c.channel)).toEqual(['newsletter'])
  expect((await put({ channel: 'whatsapp', granted: false })).status).toBe(400)
})

it('boletín: suscribe o da de baja con origen «cuenta»', async () => {
  expect((await put({ channel: 'newsletter', granted: true })).status).toBe(200)
  expect(subscribe).toHaveBeenCalledWith('t1', 'ana@example.com', {}, 'cuenta')
  expect((await put({ channel: 'newsletter', granted: false })).status).toBe(200)
  expect(unsubscribe).toHaveBeenCalledWith({}, 't1', { email: 'ana@example.com' }, 'site', 'cuenta')
})

it('WhatsApp: registra el retiro; canal ajeno o datos inválidos → 400', async () => {
  expect((await put({ channel: 'whatsapp', granted: false })).status).toBe(200)
  expect(record).toHaveBeenCalledWith({}, 't1', { email: 'ana@example.com', channel: 'whatsapp', granted: false, source: 'cuenta' })
  expect((await put({ channel: 'sms', granted: true })).status).toBe(400)
  expect((await put({ channel: 'email', granted: true })).status).toBe(400)
  expect((await put({ channel: 'newsletter', granted: 'si' })).status).toBe(400)
})

it('sin la migración 137, cambiar WhatsApp responde 503', async () => {
  record.mockResolvedValueOnce(false)
  expect((await put({ channel: 'whatsapp', granted: true })).status).toBe(503)
})
