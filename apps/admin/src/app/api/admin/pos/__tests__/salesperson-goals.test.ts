/**
 * @jest-environment node
 *
 * HU-522 · corrección del asesor · HU-523 · metas por sede
 */
import { NextRequest } from 'next/server'

const mockReassign = jest.fn()
const mockAudit = jest.fn(async () => undefined)
const mockList = jest.fn()
const mockSave = jest.fn()
let mockGuardResult: any = { user: { tenantId: 't1', email: 'a@x.co', role: 'admin' }, db: {} }

jest.mock('@/lib/pos-guard', () => ({ requirePos: () => mockGuardResult, requirePosGoals: () => ({ ...mockGuardResult, scope: null }), posGoalsAccess: async () => null }))
jest.mock('@merkiai/database', () => ({
  reassignSalesperson: (...a: unknown[]) => mockReassign(...a),
  logAudit: (...a: unknown[]) => mockAudit(...a),
  listLocationGoals: (...a: unknown[]) => mockList(...a),
  saveLocationGoal: (...a: unknown[]) => mockSave(...a),
  deleteLocationGoal: jest.fn(),
}))
jest.mock('@merkiai/database/pos', () => jest.requireActual('../../../../../../../../packages/database/src/pos/domain'))

import { PATCH } from '../sales/[id]/salesperson/route'
import { GET, PUT } from '../goals/locations/route'

const patch = (id: string, body: unknown) => PATCH(new NextRequest(`http://x/api/admin/pos/sales/${id}/salesperson`, { method: 'PATCH', body: JSON.stringify(body) }) as any, { params: Promise.resolve({ id }) })

beforeEach(() => { jest.clearAllMocks(); mockGuardResult = { user: { tenantId: 't1', email: 'a@x.co', role: 'admin' }, db: {} } })

describe('PATCH /api/admin/pos/sales/[id]/salesperson', () => {
  it('exige motivo y datos válidos', async () => {
    expect((await patch('5', { operatorId: 2 })).status).toBe(400)
    expect((await patch('x', { operatorId: 2, reason: 'otra asesora' })).status).toBe(400)
    expect(mockReassign).not.toHaveBeenCalled()
  })
  it('cambia el asesor y deja auditoría con el anterior y el nuevo', async () => {
    mockReassign.mockResolvedValue({ orderNumber: 'POS-1', ticket: 'C1-9', from: { id: 1, name: 'Ana' }, to: { id: 2, name: 'Luis' } })
    const res = await patch('5', { operatorId: 2, reason: 'La atendió Luis' })
    expect(res.status).toBe(200)
    expect(mockReassign).toHaveBeenCalledWith({}, 't1', 5, 2, expect.any(Date), null)
    expect(mockAudit).toHaveBeenCalledWith({}, expect.objectContaining({ action: 'pos.salesperson_change', entityId: 5, summary: expect.stringContaining('Ana → Luis'), metadata: expect.objectContaining({ reason: 'La atendió Luis' }) }))
  })
  it('una venta fuera de plazo devuelve el motivo', async () => {
    mockReassign.mockRejectedValue(new Error('Solo se pueden corregir ventas del mes actual o del anterior.'))
    const res = await patch('5', { operatorId: 2, reason: 'tarde' })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/mes actual/)
  })
})

describe('/api/admin/pos/goals/locations', () => {
  it('GET valida el mes y devuelve el avance', async () => {
    expect((await GET(new NextRequest('http://x/api?period=2026-13') as any)).status).toBe(400)
    mockList.mockResolvedValue({ rows: [], unassignedAdvisorTargets: 0 })
    const r = await GET(new NextRequest('http://x/api?period=2026-12') as any)
    expect(await r.json()).toEqual({ rows: [], unassignedAdvisorTargets: 0, scope: null })
  })
  it('PUT valida, guarda y audita', async () => {
    expect((await PUT(new NextRequest('http://x', { method: 'PUT', body: JSON.stringify({ locationId: 1, period: '2026-12', target: 0 }) }) as any)).status).toBe(400)
    const r = await PUT(new NextRequest('http://x', { method: 'PUT', body: JSON.stringify({ locationId: 1, period: '2026-12', target: 5000 }) }) as any)
    expect(r.status).toBe(200)
    expect(mockSave).toHaveBeenCalledWith({}, 't1', { locationId: 1, period: '2026-12', target: 5000 })
    expect(mockAudit).toHaveBeenCalledWith({}, expect.objectContaining({ action: 'pos.location_goal' }))
  })
})
