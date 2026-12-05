/**
 * @jest-environment node
 *
 * HU-141 · newsletter por segmento: solo suscriptores activos del segmento.
 */
const mockSend = jest.fn()
const mockSeg = jest.fn()
jest.mock('@/lib/auth', () => ({ getAdminUser: async () => ({ email: 'a@b.co', tenantId: 't1', role: 'admin' }) }))
jest.mock('@/lib/admin-db', () => ({ getAdminDb: () => ({}) }))
jest.mock('@merkiai/database', () => ({
  resolveEmailConfig: async () => ({ apiKey: 'k', fromEmail: 'tienda@ejemplo.com', storeName: 'Demo', provider: 'resend', credentials: {} }),
  sendWithConfig: (...a: unknown[]) => mockSend(...a),
  listActiveSubscriberEmails: async () => ({ data: [{ email: 'uno@x.co' }, { email: 'dos@x.co' }, { email: 'tres@x.co' }], error: null }),
  listSegmentSubscriberEmails: (...a: unknown[]) => mockSeg(...a),
}))
import { NextRequest } from 'next/server'
import { POST, GET } from '../send/route'

const req = (b: unknown) => new NextRequest('http://localhost/api/admin/newsletter/send', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
beforeEach(() => { mockSend.mockReset().mockResolvedValue({}); mockSeg.mockReset() })

it('con segmento envía solo a sus suscriptores', async () => {
  mockSeg.mockResolvedValueOnce(['dos@x.co'])
  const d = await (await POST(req({ subject: 'Hola', body: 'Texto', segmentId: 5 }))).json()
  expect(d).toMatchObject({ ok: true, segmentId: 5, total: 1, sent: 1 })
  expect(mockSeg).toHaveBeenCalledWith({}, 5)
  expect(mockSend.mock.calls[0][1].to).toEqual(['dos@x.co'])
})

it('segmento sin suscriptores → 422 sin enviar; sin segmento → todos', async () => {
  mockSeg.mockResolvedValueOnce([])
  expect((await POST(req({ subject: 'Hola', body: 'Texto', segmentId: 5 }))).status).toBe(422)
  expect(mockSend).not.toHaveBeenCalled()
  const d = await (await POST(req({ subject: 'Hola', body: 'Texto' }))).json()
  expect(d.total).toBe(3)
})

it('GET cuenta destinatarios por segmento', async () => {
  mockSeg.mockResolvedValueOnce(['a@x.co', 'b@x.co'])
  expect(await (await GET(new NextRequest('http://localhost/api/admin/newsletter/send?segmentId=9'))).json()).toEqual({ count: 2 })
})
