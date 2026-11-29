/**
 * @jest-environment node
 */
const resolver = jest.fn()
jest.mock('@/lib/db-target', () => ({ getDbTargetResolver: () => resolver }))
jest.mock('@/lib/admin-db', () => ({ getAdminDb: jest.fn(() => ({ kind: 'admin' })) }))
jest.mock('@merkiai/database', () => ({ createServerClient: jest.fn(() => ({ kind: 'service' })) }))

import { getProvisioningDb } from '@/lib/provisioning-db'
import { getAdminDb } from '@/lib/admin-db'

describe('HU-438 · getProvisioningDb', () => {
  beforeEach(() => jest.clearAllMocks())

  it('tenant compartido → service-role de la BD compartida', async () => {
    resolver.mockResolvedValueOnce(null)
    const r = await getProvisioningDb('t1')
    expect(r).toEqual({ db: { kind: 'service' }, dedicated: false })
    expect(getAdminDb).not.toHaveBeenCalled()
  })

  it('tenant dedicado → cliente de la fábrica (su base)', async () => {
    resolver.mockResolvedValueOnce({ url: 'https://ded.example.co', anonKey: 'k', jwtSecret: 's' })
    const r = await getProvisioningDb('t2')
    expect(r).toEqual({ db: { kind: 'admin' }, dedicated: true })
    expect(getAdminDb).toHaveBeenCalledWith('t2', 'provisioning')
  })

  it('fail-closed: si el destino no se resuelve, lanza', async () => {
    resolver.mockRejectedValueOnce(new Error('console caído'))
    await expect(getProvisioningDb('t3')).rejects.toThrow('console caído')
  })
})
