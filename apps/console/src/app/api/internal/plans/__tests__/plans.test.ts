/**
 * @jest-environment node
 *
 * HU-529 · GET /api/internal/plans — solo con el secreto interno; planes activos sin límites ni roles.
 */
import { NextRequest } from 'next/server'

const list = jest.fn(async (..._a: unknown[]) => [{ key: 'pro', name: 'Pro', price_cents: 100, currency: 'COP', features: { pos: true } }])
jest.mock('@/lib/platform-db', () => ({ platformDb: () => ({}) }))
jest.mock('@/lib/auth', () => ({ hasInternalSecret: (r: NextRequest) => r.headers.get('x-internal-secret') === 'ok' }))
jest.mock('@merkiai/database/platform/tenants', () => ({ listPlanRows: (...a: unknown[]) => list(...a) }))

import { GET } from '../route'

it('sin secreto → 401', async () => {
  expect((await GET(new NextRequest('http://x/api/internal/plans'))).status).toBe(401)
})

it('lista planes activos con columnas acotadas', async () => {
  const res = await GET(new NextRequest('http://x/api/internal/plans', { headers: { 'x-internal-secret': 'ok' } }))
  expect(res.status).toBe(200)
  expect((await res.json()).plans[0].key).toBe('pro')
  expect(list).toHaveBeenCalledWith({}, { columns: 'key, name, price_cents, currency, features', activeOnly: true })
})
