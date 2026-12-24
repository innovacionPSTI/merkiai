/**
 * @jest-environment node
 *
 * HU-524 · supervisor de sede: metas y asesores acotados a sus sedes.
 */
import { NextRequest } from 'next/server'

const mockAudit = jest.fn(async () => undefined)
const mockSaveSup = jest.fn()
const mockSaveLoc = jest.fn()
const mockUpsertGoal = jest.fn()
const mockDeleteGoal = jest.fn()
const mockCanManage = jest.fn()
const mockGoalOpLocs = jest.fn()
const mockReassign = jest.fn()
const admin = { user: { tenantId: 't1', email: 'admin@x.co', role: 'admin' }, db: {} }
let mockGoals: any = { ...admin, scope: [1] }
let mockPos: any = admin

jest.mock('@/lib/pos-guard', () => ({ requirePos: () => mockPos, requirePosGoals: () => mockGoals, posGoalsAccess: async () => mockGoals.scope }))
jest.mock('@merkiai/database', () => ({
  logAudit: (...a: unknown[]) => mockAudit(...a),
  listPanelSupervisors: async () => [],
  savePanelSupervisor: (...a: unknown[]) => mockSaveSup(...a),
  deletePanelSupervisor: jest.fn(),
  listLocationGoals: async () => ({ rows: [], unassignedAdvisorTargets: 0 }),
  saveLocationGoal: (...a: unknown[]) => mockSaveLoc(...a),
  deleteLocationGoal: jest.fn(),
  locationGoalLocation: async () => 2,
  upsertPosGoal: (...a: unknown[]) => mockUpsertGoal(...a),
  deletePosGoal: (...a: unknown[]) => mockDeleteGoal(...a),
  canManageOperatorGoal: (...a: unknown[]) => mockCanManage(...a),
  posGoalOperatorLocations: (...a: unknown[]) => mockGoalOpLocs(...a),
  reassignSalesperson: (...a: unknown[]) => mockReassign(...a),
  listPosGoals: jest.fn(), copyPosGoals: jest.fn(), posGoalsToCsv: jest.fn(), listMarkets: async () => [], defaultMarket: () => ({ currency: 'COP' }), listPosOperators: async () => [],
}))
jest.mock('@merkiai/database/pos', () => jest.requireActual('../../../../../../../../packages/database/src/pos/domain'))

import * as sup from '../supervisors/route'
import * as loc from '../goals/locations/route'
import * as goals from '../goals/route'
import { PATCH } from '../sales/[id]/salesperson/route'

const req = (url: string, method: string, body?: unknown) => new NextRequest(url, { method, body: body === undefined ? undefined : JSON.stringify(body) }) as any

beforeEach(() => { jest.clearAllMocks(); mockGoals = { ...admin, user: { ...admin.user, email: 'sup@x.co', role: 'vendedor' }, scope: [1] }; mockPos = admin })

describe('/api/admin/pos/supervisors (solo Admin)', () => {
  it('valida correo y sedes, guarda y audita', async () => {
    expect((await sup.PUT(req('http://x', 'PUT', { email: 'no', locationIds: [1] }))).status).toBe(400)
    expect((await sup.PUT(req('http://x', 'PUT', { email: 'sup@x.co', locationIds: [] }))).status).toBe(400)
    const r = await sup.PUT(req('http://x', 'PUT', { email: ' Sup@X.co ', locationIds: [1, 1, 2] }))
    expect(r.status).toBe(200)
    expect(mockSaveSup).toHaveBeenCalledWith({}, 't1', { email: 'sup@x.co', locationIds: [1, 2] })
    expect(mockAudit).toHaveBeenCalledWith({}, expect.objectContaining({ action: 'pos.supervisor_save' }))
  })
  it('un usuario sin permiso de datos no gestiona supervisores', async () => {
    mockPos = { error: new Response(null, { status: 403 }) }
    expect((await sup.PUT(req('http://x', 'PUT', { email: 'a@x.co', locationIds: [1] }))).status).toBe(403)
    expect(mockSaveSup).not.toHaveBeenCalled()
  })
})

describe('alcance del supervisor de sede', () => {
  it('meta de sede: solo sus sedes', async () => {
    expect((await loc.PUT(req('http://x', 'PUT', { locationId: 2, period: '2026-12', target: 100 }))).status).toBe(403)
    expect((await loc.PUT(req('http://x', 'PUT', { locationId: 1, period: '2026-12', target: 100 }))).status).toBe(200)
    expect(mockSaveLoc).toHaveBeenCalledTimes(1)
    expect((await loc.DELETE(req('http://x?id=9', 'DELETE'))).status).toBe(403) // la meta 9 es de la sede 2
  })
  it('GET informa el alcance para la UI', async () => {
    expect(await (await loc.GET(req('http://x?period=2026-12', 'GET'))).json()).toEqual(expect.objectContaining({ scope: [1] }))
  })
  it('meta de asesor: solo asesores de sus sedes', async () => {
    mockCanManage.mockResolvedValue(false)
    const body = { operatorId: 3, period: '2026-12', target: 100, commissionPct: 1, bonusPct: 0 }
    expect((await goals.PUT(req('http://x', 'PUT', body))).status).toBe(403)
    expect(mockUpsertGoal).not.toHaveBeenCalled()
    mockGoalOpLocs.mockResolvedValue({ found: true, locations: [1, 2] })
    expect((await goals.DELETE(req('http://x?id=4', 'DELETE'))).status).toBe(403)
    mockGoalOpLocs.mockResolvedValue({ found: true, locations: [1] })
    expect((await goals.DELETE(req('http://x?id=4', 'DELETE'))).status).toBe(200)
    expect(mockDeleteGoal).toHaveBeenCalledWith({}, 't1', 4)
  })
  it('corrección del asesor: pasa el alcance a la consulta', async () => {
    mockReassign.mockResolvedValue({ orderNumber: 'POS-1', ticket: null, from: { id: 1, name: 'Ana' }, to: { id: 2, name: 'Luis' } })
    const r = await PATCH(req('http://x', 'PATCH', { operatorId: 2, reason: 'La atendió Luis' }), { params: Promise.resolve({ id: '5' }) })
    expect(r.status).toBe(200)
    expect(mockReassign).toHaveBeenCalledWith({}, 't1', 5, 2, expect.any(Date), [1])
  })
})
