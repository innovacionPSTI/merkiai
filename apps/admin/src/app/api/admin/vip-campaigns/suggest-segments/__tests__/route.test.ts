/**
 * @jest-environment node
 *
 * HU-295 · sugerir y crear (con confirmación) la audiencia de una campaña VIP.
 */
import { NextRequest } from 'next/server'

const mockSuggest = jest.fn()
const mockCreate = jest.fn()
const mockAudit = jest.fn(async () => undefined)
let mockGuard: any = { adminUser: { tenantId: 't1', email: 'a@x.co', role: 'admin' }, db: {} }
jest.mock('../../_guard', () => ({ vipGuard: async () => mockGuard }))
jest.mock('@merkiai/database', () => ({
  suggestSegmentsForCampaign: (...a: unknown[]) => mockSuggest(...a),
  createSuggestedSegment: (...a: unknown[]) => mockCreate(...a),
  logAudit: (...a: unknown[]) => mockAudit(...a),
}))

import { POST, PUT } from '../route'

beforeEach(() => { jest.clearAllMocks(); mockGuard = { adminUser: { tenantId: 't1', email: 'a@x.co', role: 'admin' }, db: {} } })
const req = (method: string, body: unknown) => new NextRequest('http://x', { method, body: JSON.stringify(body) }) as any

it('sugiere con el alcance saneado', async () => {
  mockSuggest.mockResolvedValue([{ key: 'affinity:scope', size: 6 }])
  const r = await POST(req('POST', { product_ids: [1, 'x', -2], category_ids: [3] }))
  expect(await r.json()).toEqual({ suggestions: [{ key: 'affinity:scope', size: 6 }] })
  expect(mockSuggest).toHaveBeenCalledWith({}, 't1', { productIds: [1], categoryIds: [3] })
})

it('crea solo propuestas válidas y lo audita', async () => {
  expect((await PUT(req('PUT', { key: 'existing:4', name: 'X' }))).status).toBe(400)
  mockCreate.mockResolvedValue({ id: 9, size: 12 })
  const r = await PUT(req('PUT', { key: 'rules:recurrent-high', name: 'Recurrentes', product_ids: [1] }))
  expect(r.status).toBe(201)
  expect((await r.json()).segment).toEqual({ id: 9, name: 'Recurrentes', size: 12 })
  expect(mockCreate).toHaveBeenCalledWith({}, 't1', { key: 'rules:recurrent-high', name: 'Recurrentes', scope: { productIds: [1], categoryIds: [] } })
  expect(mockAudit).toHaveBeenCalledWith({}, expect.objectContaining({ action: 'segment.create_suggested', entityId: 9 }))
})

it('propuesta vencida → 400 con el motivo', async () => {
  mockCreate.mockRejectedValue(new Error('La propuesta ya no aplica; vuelve a pedir sugerencias.'))
  const r = await PUT(req('PUT', { key: 'affinity:scope', name: 'Ropa' }))
  expect(r.status).toBe(400)
  expect((await r.json()).error).toMatch(/ya no aplica/)
})

it('sin acceso a Ventas VIP → 403', async () => {
  mockGuard = { error: new Response(null, { status: 403 }) }
  expect((await POST(req('POST', {}))).status).toBe(403)
})
