/**
 * @jest-environment node
 *
 * HU-161 · POST /api/webhooks/email (Resend → rebotes y quejas a la lista de supresión).
 */
import { NextRequest } from 'next/server'
import { createHmac } from 'crypto'

const SECRET = 'whsec_' + Buffer.from('secreto-de-prueba-123').toString('base64')
const mockAdd = jest.fn(async () => true)
let mockInstance: unknown = { provider: 'resend', credentials: { webhook_secret: SECRET } }
let mockTenant: unknown = { tenantId: 't1' }

jest.mock('@merkiai/database', () => {
  const real = jest.requireActual('../../../../../../packages/database/src/lib/email-suppression')
  const hook = jest.requireActual('../../../../../../packages/database/src/lib/email-webhook')
  return {
    getActiveInstance: async () => mockInstance,
    verifySvixSignature: hook.verifySvixSignature,
    suppressionFromResendEvent: real.suppressionFromResendEvent,
    addSuppression: (...a: unknown[]) => (mockAdd as (...x: unknown[]) => Promise<boolean>)(...a),
  }
})
jest.mock('@/lib/machine-db', () => ({ getMachineDb: () => ({}) }))
jest.mock('@/lib/tenant-context', () => ({ tryResolveTenantByHost: async () => mockTenant }))

import { POST } from '../webhooks/email/route'

const send = (evt: unknown, o: { secret?: string; ts?: number } = {}) => {
  const body = JSON.stringify(evt)
  const id = 'msg_' + Math.random().toString(36).slice(2)
  const ts = String(Math.floor((o.ts ?? Date.now()) / 1000))
  const key = Buffer.from((o.secret ?? SECRET).replace(/^whsec_/, ''), 'base64')
  const sig = 'v1,' + createHmac('sha256', key).update(`${id}.${ts}.${body}`).digest('base64')
  return POST(new NextRequest('https://tienda.example/api/webhooks/email', { method: 'POST', body, headers: { 'svix-id': id, 'svix-timestamp': ts, 'svix-signature': sig } }))
}

beforeEach(() => { jest.clearAllMocks(); mockInstance = { provider: 'resend', credentials: { webhook_secret: SECRET } }; mockTenant = { tenantId: 't1' } })

it('rebote permanente → suprime la dirección de la tienda del host', async () => {
  const r = await send({ type: 'email.bounced', data: { to: ['Ana@x.co'], bounce: { type: 'Permanent', message: 'No such user' } } })
  expect(r.status).toBe(200)
  expect(mockAdd).toHaveBeenCalledWith({}, 't1', expect.objectContaining({ email: 'ana@x.co', reason: 'bounce', source: 'webhook' }))
})

it('queja → suprime; entregado → se ignora', async () => {
  await send({ type: 'email.complained', data: { to: ['b@x.co'] } })
  expect(mockAdd).toHaveBeenCalledWith({}, 't1', expect.objectContaining({ email: 'b@x.co', reason: 'complaint' }))
  mockAdd.mockClear()
  expect(await (await send({ type: 'email.delivered', data: { to: ['b@x.co'] } })).json()).toMatchObject({ ignored: true })
  expect(mockAdd).not.toHaveBeenCalled()
})

it('fail-closed: firma inválida, sin secreto o firma vieja → 401 sin tocar nada', async () => {
  const evt = { type: 'email.bounced', data: { to: ['c@x.co'] } }
  expect((await send(evt, { secret: 'whsec_' + Buffer.from('otra').toString('base64') })).status).toBe(401)
  expect((await send(evt, { ts: Date.now() - 3600_000 })).status).toBe(401)
  mockInstance = { provider: 'resend', credentials: {} }
  expect((await send(evt)).status).toBe(401)
  mockInstance = { provider: 'smtp', credentials: { webhook_secret: SECRET } }
  expect((await send(evt)).status).toBe(401)
  expect(mockAdd).not.toHaveBeenCalled()
})

it('host sin tienda → 404', async () => {
  mockTenant = null
  expect((await send({ type: 'email.bounced', data: { to: ['c@x.co'] } })).status).toBe(404)
})
