/**
 * @jest-environment node
 *
 * HU-296 · APIs de plantillas y campañas recurrentes (gated por ventas_vip).
 */
const user = { id: 'u1', email: 'm@example.com', role: 'admin', tenantId: 't1' }
jest.mock('@/lib/auth', () => ({ getAdminUser: jest.fn(async () => user) }))
const canAccess = jest.fn(() => true)
jest.mock('@/lib/roles', () => ({ userCanAccess: () => canAccess() }))
jest.mock('@/lib/admin-db', () => ({ getAdminDb: () => ({}) }))
jest.mock('@merkiai/database', () => ({
  createCampaignWithRecurrence: jest.fn(async () => ({ id: 5, created: 1 })),
  createCampaign: jest.fn(async () => ({ id: 6 })),
  createCampaignFromTemplate: jest.fn(async () => ({ id: 9, created: 0 })),
  saveCampaignAsTemplate: jest.fn(async () => ({ id: 2, name: 'BF' })),
  listCampaigns: jest.fn(async () => [{ id: 5 }]),
  listCampaignTemplates: jest.fn(async () => []),
  isRecurrence: (v: unknown) => ['none', 'weekly', 'monthly', 'yearly'].includes(v as string),
}))
const mockDb = jest.requireMock('@merkiai/database') as Record<string, jest.Mock>

import { NextRequest } from 'next/server'
import { POST as createCampaignRoute } from '../../vip-campaigns/route'
import { POST as saveTemplate } from '../route'
import { POST as useTemplate } from '../[id]/use/route'

const req = (url: string, body: object) => new NextRequest(`http://localhost${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const base = { name: 'BF', starts_at: '2026-11-27T05:00:00Z', ends_at: '2026-11-28T05:00:00Z', product_ids: [1] }

beforeEach(() => { jest.clearAllMocks(); canAccess.mockReturnValue(true) })

it('campaña con recurrencia → crea la serie', async () => {
  const res = await createCampaignRoute(req('/api/admin/vip-campaigns', { ...base, recurrence: 'yearly' }))
  expect(res.status).toBe(200)
  expect(mockDb.createCampaignWithRecurrence).toHaveBeenCalledWith(expect.objectContaining({ recurrence: 'yearly' }), {}, 't1')
  expect((await res.json()).occurrences).toBe(1)
})

it('sin recurrencia → campaña simple (compatibilidad)', async () => {
  await createCampaignRoute(req('/api/admin/vip-campaigns', base))
  expect(mockDb.createCampaign).toHaveBeenCalled()
  expect(mockDb.createCampaignWithRecurrence).not.toHaveBeenCalled()
})

it('guardar como plantilla y usarla', async () => {
  expect((await saveTemplate(req('/api/admin/vip-templates', { campaign_id: 5 }))).status).toBe(201)
  const res = await useTemplate(req('/api/admin/vip-templates/2/use', { starts_at: '2027-03-10T15:00:00Z' }), { params: Promise.resolve({ id: '2' }) })
  expect(res.status).toBe(201)
  expect(mockDb.createCampaignFromTemplate).toHaveBeenCalledWith({}, 't1', 2, '2027-03-10T15:00:00Z', undefined)
})

it('fecha inválida → 400; sin permiso → 403', async () => {
  expect((await useTemplate(req('/x', { starts_at: 'nope' }), { params: Promise.resolve({ id: '2' }) })).status).toBe(400)
  canAccess.mockReturnValue(false)
  expect((await saveTemplate(req('/api/admin/vip-templates', { campaign_id: 5 }))).status).toBe(403)
})
