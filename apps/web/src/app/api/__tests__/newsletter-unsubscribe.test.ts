/**
 * @jest-environment node
 *
 * HU-163 · baja del boletín (enlace personal) y bajas entrantes de la plataforma.
 */
import { NextRequest } from 'next/server'

const TOKEN = '11111111-2222-4333-8444-555555555555'
const mockUnsub = jest.fn()
const mockPropagate = jest.fn(async () => true)
let mockWebhookToken: string | null = 'token-secreto-de-prueba-123'
let mockTenant: unknown = { tenantId: 't1' }

jest.mock('@merkiai/database', () => {
  const real = jest.requireActual('../../../../../../packages/database/src/queries/newsletter')
  return {
    isUnsubscribeToken: real.isUnsubscribeToken,
    parseNewsletterUnsubscribe: real.parseNewsletterUnsubscribe,
    unsubscribeNewsletter: (...a: unknown[]) => mockUnsub(...a),
    unsubscribeMarketingContact: (...a: unknown[]) => (mockPropagate as (...x: unknown[]) => Promise<boolean>)(...a),
    getMarketingWebhookToken: async () => mockWebhookToken,
  }
})
jest.mock('@/lib/machine-db', () => ({ getMachineDb: () => ({}) }))
jest.mock('@/lib/tenant-context', () => ({ resolveTenant: async () => ({ tenantId: 't1' }), tryResolveTenantByHost: async () => mockTenant }))

import { POST as unsubscribe } from '../newsletter/unsubscribe/route'
import { GET as hookGet, POST as hookPost } from '../webhooks/newsletter/route'

beforeEach(() => { jest.clearAllMocks(); mockWebhookToken = 'token-secreto-de-prueba-123'; mockTenant = { tenantId: 't1' } })

describe('POST /api/newsletter/unsubscribe', () => {
  it('da de baja con el token y lo propaga a la plataforma', async () => {
    mockUnsub.mockResolvedValue('ana@x.co')
    const r = await unsubscribe(new NextRequest('http://x', { method: 'POST', body: JSON.stringify({ token: TOKEN }) }))
    expect(r.status).toBe(200)
    expect(mockUnsub).toHaveBeenCalledWith({}, 't1', { token: TOKEN }, 'site')
    expect(mockPropagate).toHaveBeenCalledWith({}, 't1', 'ana@x.co')
  })
  it('token inválido → 400; token desconocido → 200 sin propagar (no revela si existe)', async () => {
    expect((await unsubscribe(new NextRequest('http://x', { method: 'POST', body: JSON.stringify({ token: 'x' }) }))).status).toBe(400)
    mockUnsub.mockResolvedValue(null)
    expect((await unsubscribe(new NextRequest('http://x', { method: 'POST', body: JSON.stringify({ token: TOKEN }) }))).status).toBe(200)
    expect(mockPropagate).not.toHaveBeenCalled()
  })
})

describe('/api/webhooks/newsletter', () => {
  const url = (tok: string) => `https://tienda.example/api/webhooks/newsletter?token=${tok}`
  it('Mailchimp valida la URL con GET (solo con el token correcto)', async () => {
    expect((await hookGet(new NextRequest(url('token-secreto-de-prueba-123')))).status).toBe(200)
    expect((await hookGet(new NextRequest(url('otro')))).status).toBe(401)
  })
  it('baja entrante de Mailchimp → se refleja en el sitio', async () => {
    const r = await hookPost(new NextRequest(url('token-secreto-de-prueba-123'), { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'type=unsubscribe&data%5Bemail%5D=ana%40x.co' }))
    expect(r.status).toBe(200)
    expect(mockUnsub).toHaveBeenCalledWith({}, 't1', { email: 'ana@x.co' }, 'provider')
  })
  it('sin token configurado o token incorrecto → 401 sin tocar nada', async () => {
    const body = JSON.stringify({ event_type: 'subscription.deleted', data: { email: 'b@x.co' } })
    expect((await hookPost(new NextRequest(url('mal'), { method: 'POST', headers: { 'content-type': 'application/json' }, body }))).status).toBe(401)
    mockWebhookToken = null
    expect((await hookPost(new NextRequest(url('token-secreto-de-prueba-123'), { method: 'POST', headers: { 'content-type': 'application/json' }, body }))).status).toBe(401)
    expect(mockUnsub).not.toHaveBeenCalled()
  })
  it('eventos que no son baja se ignoran', async () => {
    const r = await hookPost(new NextRequest(url('token-secreto-de-prueba-123'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event_type: 'subscription.created', data: { email: 'c@x.co' } }) }))
    expect(await r.json()).toMatchObject({ ignored: true })
    expect(mockUnsub).not.toHaveBeenCalled()
  })
})
