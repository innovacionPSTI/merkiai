/**
 * @jest-environment node
 *
 * HU-155 · /api/vitals: siempre 204, valida/normaliza y guarda por tenant.
 */
jest.mock('@/lib/tenant-context', () => ({ resolveTenant: jest.fn(async () => ({ tenantId: 't1' })) }))
jest.mock('@/lib/machine-db', () => ({ getMachineDb: () => ({}) }))
jest.mock('@merkiai/database', () => {
  const actual = jest.requireActual('@merkiai/database/testing').realDataFns()
  return { ...actual, recordWebVitals: jest.fn(async () => 1) }
})

import { NextRequest } from 'next/server'
import { POST } from '../vitals/route'
import { recordWebVitals } from '@merkiai/database'

const post = (body: string) => POST(new NextRequest('http://localhost/api/vitals', { method: 'POST', body }))

beforeEach(() => (recordWebVitals as jest.Mock).mockClear())

it('guarda solo las muestras válidas, con la ruta normalizada', async () => {
  const res = await post(JSON.stringify({ samples: [
    { name: 'LCP', value: 3100, route: '/es/producto/cafe?x=1', device: 'mobile' },
    { name: 'FID', value: 3, route: '/' },
  ] }))
  expect(res.status).toBe(204)
  expect(recordWebVitals).toHaveBeenCalledWith({}, 't1', [
    { route: '/producto/[slug]', metric: 'LCP', value: 3100, rating: 'needs-improvement', device: 'mobile' },
  ])
})

it('cuerpo inválido o enorme → 204 sin guardar', async () => {
  expect((await post('no-json')).status).toBe(204)
  expect((await post('x'.repeat(5000))).status).toBe(204)
  expect(recordWebVitals).not.toHaveBeenCalled()
})
