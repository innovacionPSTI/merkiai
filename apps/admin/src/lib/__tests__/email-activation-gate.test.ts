/**
 * @jest-environment node
 *
 * HU-175 · ADR-013 · No se activa una configuración de correo cuyo dominio
 * remitente no está verificado; un resultado indeterminado no bloquea.
 */
const mockGetAdminUser = jest.fn()
jest.mock('@/lib/auth', () => ({ getAdminUser: () => mockGetAdminUser() }))
jest.mock('@/lib/admin-db', () => ({ getAdminDb: () => ({}) }))

const mockList = jest.fn()
const mockSetActive = jest.fn()
const mockCheck = jest.fn()
jest.mock('@merkiai/database', () => ({
  listInstances: (...a: unknown[]) => mockList(...a),
  setActiveInstance: (...a: unknown[]) => mockSetActive(...a),
  getProviderDef: () => ({ requiredKeys: ['host', 'from_email'], fields: [] }),
  missingRequired: () => [],
  blocksActivation: (s: string) => s === 'pending' || s === 'failed' || s === 'missing',
}))
jest.mock('@/lib/email-domain-check', () => ({ runDomainCheck: (...a: unknown[]) => mockCheck(...a) }))
jest.mock('@/lib/mask-instance', () => ({ maskInstance: (i: unknown) => i }))

import { NextRequest } from 'next/server'
import { activateHandler } from '../instance-api'

const req = (id: string) => new NextRequest('http://localhost/api/admin/email-instances/activate', { method: 'POST', body: JSON.stringify({ id }) })

beforeEach(() => {
  jest.clearAllMocks()
  mockGetAdminUser.mockResolvedValue({ role: 'admin', tenantId: 't1', email: 'a@b.com' })
  mockList.mockResolvedValue([{ id: 'i1', provider: 'smtp', credentials: { host: 'smtp.x.com', from_email: 'p@mitienda.com' } }])
})

it('bloquea con 409 y devuelve los registros si el dominio está pendiente', async () => {
  mockCheck.mockResolvedValue({ domain: 'mitienda.com', status: 'pending', records: [{ purpose: 'DKIM' }] })
  const res = await activateHandler('email', req('i1'))
  expect(res.status).toBe(409)
  const body = await res.json()
  expect(body.code).toBe('domain_not_verified')
  expect(body.check.records).toHaveLength(1)
  expect(mockSetActive).not.toHaveBeenCalled()
})

it('activa si el dominio está verificado o si no se pudo determinar', async () => {
  for (const status of ['verified', 'unknown']) {
    mockCheck.mockResolvedValue({ domain: 'mitienda.com', status, records: [] })
    const res = await activateHandler('email', req('i1'))
    expect(res.status).toBe(200)
  }
  expect(mockSetActive).toHaveBeenCalledTimes(2)
})

it('otros tipos de integración no pasan por la comprobación de dominio', async () => {
  await activateHandler('payment', req('i1'))
  expect(mockCheck).not.toHaveBeenCalled()
})
