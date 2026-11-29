/**
 * @jest-environment node
 *
 * HU-322/323 · cambio de estado de una solicitud: acceso, transición, aviso y certificado.
 */
jest.mock('@/lib/vertical-gate', () => ({ verticalAccess: jest.fn(async () => ({ user: { tenantId: 't1', email: 'ops@example.com', role: 'admin' }, db: {} })) }))
jest.mock('@/lib/store-url', () => ({ resolveStoreBaseUrl: jest.fn(async () => 'https://tienda.example.com') }))
jest.mock('@merkiai/database', () => {
  const actual = jest.requireActual('@merkiai/database/testing').realDataFns()
  return {
    ...actual,
    changeRequestStatus: jest.fn(),
    logAudit: jest.fn(async () => undefined),
    resolveEmailConfig: jest.fn(async () => ({ apiKey: 'k', fromEmail: 'no-reply@example.com', storeName: 'Tienda', provider: 'resend' })),
    sendRawEmail: jest.fn(async () => undefined),
    issueCertificateForRequest: jest.fn(async () => ({ code: '2345-6789-AB' })),
  }
})
import { NextRequest } from 'next/server'
import { POST } from '../[id]/status/route'
import { changeRequestStatus, sendRawEmail, issueCertificateForRequest, logAudit } from '@merkiai/database'
import { verticalAccess } from '@/lib/vertical-gate'

const type = { id: 1, key: 'cert', name: 'Certificación', states: [{ key: 'pendiente', label: 'Recibida' }, { key: 'aprobada', label: 'Aprobada', terminal: true, notify: true }], transitions: { pendiente: ['aprobada'] }, initialState: 'pendiente', fields: [], certificateState: 'aprobada', active: true }
const request = { id: 9, typeId: 1, number: 'SOL-261129-ABCD', status: 'aprobada', applicantName: 'Ana', applicantEmail: 'ana@example.com', data: [], utm: {}, createdAt: '', updatedAt: '' }
const post = (body: object) => POST(new NextRequest('http://localhost/api/admin/requests/9/status', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: '9' }) })

beforeEach(() => jest.clearAllMocks())

it('sin acceso → 401', async () => {
  ;(verticalAccess as jest.Mock).mockResolvedValueOnce(null)
  expect((await post({ to: 'aprobada' })).status).toBe(401)
})

it('transición inválida → error de la capa de datos', async () => {
  ;(changeRequestStatus as jest.Mock).mockResolvedValueOnce({ ok: false, error: 'Ese cambio de estado no está permitido para este trámite.', status: 409 })
  expect((await post({ to: 'pendiente' })).status).toBe(409)
})

it('aprobar: audita, emite certificado y avisa con enlace de verificación', async () => {
  ;(changeRequestStatus as jest.Mock).mockResolvedValueOnce({ ok: true, request, type, changed: true, notify: true })
  const res = await post({ to: 'aprobada', comment: '¡Felicitaciones!' })
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({ ok: true, status: 'aprobada', certificate: { code: '2345-6789-AB' } })
  expect(issueCertificateForRequest).toHaveBeenCalled()
  expect(logAudit).toHaveBeenCalledWith({}, expect.objectContaining({ action: 'request.status', entityId: 'SOL-261129-ABCD' }))
  const mail = (sendRawEmail as jest.Mock).mock.calls[0][1]
  expect(mail.to).toBe('ana@example.com')
  expect(mail.html).toContain('https://tienda.example.com/verificar/2345-6789-AB')
  expect(mail.html).toContain('¡Felicitaciones!')
})
