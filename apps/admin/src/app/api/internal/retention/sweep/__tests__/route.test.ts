/**
 * @jest-environment node
 *
 * HU-185 AC-3 · barrido de retención: secreto interno, BD compartida + dedicados.
 */
import { NextRequest } from 'next/server'

jest.mock('@merkiai/database', () => ({
  ...require('@merkiai/database/testing').realDataFns(),
  createServerClient: jest.fn(() => ({ kind: 'shared' })),
  purgeExpiredData: jest.fn(async () => [{ table: 'audit_log', deleted: 2 }, { table: 'web_vitals', deleted: 0, error: 'relation does not exist' }]),
}))
jest.mock('@/lib/admin-db', () => ({ getAdminDb: jest.fn((id: string) => ({ kind: 'dedicated', id })) }))
import { purgeExpiredData } from '@merkiai/database'
import { POST } from '../route'
import { __resetRateLimit } from '@/lib/rate-limit'
import { signTenantContext } from '@merkiai/tenancy/tenant-context'

const SECRET = 'test-secret-0123456789abcdef'
const DED = '11111111-1111-1111-1111-111111111111'
const req = (body: object, secret: string | null = SECRET) => new NextRequest('http://localhost/api/internal/retention/sweep', {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...(secret ? { 'x-internal-secret': secret } : {}) }, body: JSON.stringify(body),
})

beforeAll(() => { process.env.INTERNAL_API_SECRET = SECRET })
beforeEach(() => { jest.clearAllMocks(); __resetRateLimit() })

it('sin secreto → 401 y no purga', async () => {
  expect((await POST(req({}, null))).status).toBe(401)
  expect(purgeExpiredData).not.toHaveBeenCalled()
})

it('purga la compartida y cada dedicado con contexto firmado; reporta totales y errores', async () => {
  const ok = await signTenantContext({ tenantId: DED, audience: 'admin' }, SECRET)
  const forged = await signTenantContext({ tenantId: '22222222-2222-2222-2222-222222222222', audience: 'admin' }, 'otro-secreto-0123456789abcdef')
  const res = await POST(req({ dedicatedTenantContexts: [ok, forged, 'basura'] }))
  expect(res.status).toBe(200)
  const body = await res.json()
  expect(purgeExpiredData).toHaveBeenCalledTimes(2)
  expect((purgeExpiredData as jest.Mock).mock.calls[1][0]).toEqual({ kind: 'dedicated', id: DED })
  expect(body).toMatchObject({ sharedDeleted: 2, dedicated: { [DED]: 2 }, errors: 2 })
})

it('HU-198 · una lista de tenants sin firma no se procesa (fail-closed)', async () => {
  const res = await POST(req({ dedicatedTenantIds: [DED] }))
  expect(res.status).toBe(200)
  expect(purgeExpiredData).toHaveBeenCalledTimes(1)
})
