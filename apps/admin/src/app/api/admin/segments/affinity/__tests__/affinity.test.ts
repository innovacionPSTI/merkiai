/**
 * @jest-environment node
 *
 * HU-141 · segmentos por afinidad: el GET nunca expone clientes; el POST guarda
 * los grupos elegidos con su nombre y audita.
 */
const mockSave = jest.fn()
const mockAudit = jest.fn()
jest.mock('@/lib/auth', () => ({ getAdminUser: async () => ({ email: 'a@b.co', tenantId: 't1', role: 'admin', allowedSections: ['clientes'] }) }))
jest.mock('@/lib/roles', () => ({ userCanAccess: (u: { allowedSections: string[] }, s: string) => u.allowedSections.includes(s) }))
jest.mock('@/lib/admin-db', () => ({ getAdminDb: () => ({}) }))
const cluster = { key: 0, suggestedName: 'Frecuentes · Café', size: 12, traits: { topCategories: [], avgOrders: 4, avgSpend: 100, medianRecencyDays: 10 }, customerIds: ['c1', 'c2'] }
jest.mock('@merkiai/database', () => ({
  loadCustomerProfiles: async () => ({ profiles: [], categoryNames: new Map() }),
  clusterProfiles: () => ({ customers: 30, k: 2, silhouette: 0.6, discarded: 0, clusters: [cluster] }),
  saveAffinitySegment: (...a: unknown[]) => mockSave(...a),
  logAudit: (...a: unknown[]) => mockAudit(...a),
}))
import { NextRequest } from 'next/server'
import { GET, POST } from '../route'

beforeEach(() => { mockSave.mockReset().mockResolvedValue(77); mockAudit.mockReset() })

it('GET devuelve grupos sin ids de clientes', async () => {
  const d = await (await GET()).json()
  expect(d.clusters[0]).toMatchObject({ key: 0, size: 12, suggestedName: 'Frecuentes · Café' })
  expect(JSON.stringify(d)).not.toContain('c1')
})

it('POST guarda con el nombre elegido y audita; clave inexistente → 409', async () => {
  const req = (b: unknown) => new NextRequest('http://localhost/x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
  const r = await POST(req({ selections: [{ key: 0, name: 'Amantes del café' }] }))
  expect(r.status).toBe(201)
  expect(mockSave).toHaveBeenCalledWith({}, 't1', cluster, 'Amantes del café')
  expect(mockAudit).toHaveBeenCalledWith({}, expect.objectContaining({ action: 'segments.affinity' }))
  expect((await POST(req({ selections: [{ key: 9 }] }))).status).toBe(409)
  expect((await POST(req({ selections: [] }))).status).toBe(400)
})
