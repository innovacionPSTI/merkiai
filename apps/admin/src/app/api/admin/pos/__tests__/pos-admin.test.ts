/**
 * @jest-environment node
 *
 * E25 · panel del POS: plan (límites por caja y sede), emparejamiento, revocación,
 * periféricos y cajeros con PIN válido.
 */
const mockGuard = jest.fn()
const mockAudit = jest.fn()
const mockCreateDevice = jest.fn()
const mockIssue = jest.fn()
const mockRevoke = jest.fn()
const mockUnpair = jest.fn()
const mockApprove = jest.fn()
const mockPeriph = jest.fn()
const mockCreateOp = jest.fn()
jest.mock('@/lib/pos-guard', () => ({ requirePos: () => mockGuard() }))
jest.mock('@merkiai/database', () => {
  const real = jest.requireActual('../../../../../../../../packages/database/src/queries/pos')
  return {
    posLimitCheck: real.posLimitCheck, normalizePeripherals: real.normalizePeripherals,
    listPosDevices: async () => [{ id: 1, status: 'active', location_id: 1 }],
    listLocations: async () => [{ id: 1, name: 'Centro' }],
    createPosDevice: (...a: unknown[]) => mockCreateDevice(...a),
    issuePairingCode: (...a: unknown[]) => mockIssue(...a),
    revokePosDevice: (...a: unknown[]) => mockRevoke(...a),
    unpairPosDevice: (...a: unknown[]) => mockUnpair(...a),
    approvePosDevice: (...a: unknown[]) => mockApprove(...a),
    setPosDevicePeripherals: (...a: unknown[]) => mockPeriph(...a),
    createPosOperator: (...a: unknown[]) => mockCreateOp(...a),
    listPosOperators: async () => [],
    logAudit: (...a: unknown[]) => mockAudit(...a),
  }
})
import { NextRequest } from 'next/server'
import { POST as CREATE } from '../devices/route'
import { POST as ACT, PATCH } from '../devices/[id]/route'
import { POST as CREATE_OP } from '../operators/route'

const req = (method: string, b: unknown) => new NextRequest('http://localhost/x', { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
const g = (limits = { maxDevices: null as number | null, maxLocations: null as number | null }) => ({ user: { tenantId: 't1', email: 'a@b.co', role: 'admin' }, db: {}, entitlements: null, dineIn: true, limits })
const params = Promise.resolve({ id: '1' })

beforeEach(() => {
  mockGuard.mockReset().mockResolvedValue(g())
  for (const m of [mockAudit, mockRevoke, mockPeriph]) m.mockReset().mockResolvedValue(undefined)
  mockCreateDevice.mockReset().mockResolvedValue({ id: 2, prefix: 'C02', name: 'Caja 2' })
  mockIssue.mockReset().mockResolvedValue({ code: 'MKP-x-ABCDEFGH', expiresAt: '2026-12-05T10:15:00Z' })
  mockCreateOp.mockReset().mockResolvedValue({ id: 5, name: 'Ana', role: 'cashier' })
})

it('crear caja: valida sede y respeta los límites del plan', async () => {
  expect((await CREATE(req('POST', { name: 'Caja 2' }))).status).toBe(400)
  mockGuard.mockResolvedValueOnce(g({ maxDevices: 1, maxLocations: null }))
  expect((await CREATE(req('POST', { name: 'Caja 2', locationId: 1 }))).status).toBe(403)
  mockGuard.mockResolvedValueOnce(g({ maxDevices: 5, maxLocations: 1 }))
  expect((await CREATE(req('POST', { name: 'Caja 2', locationId: 2 }))).status).toBe(403)
  const ok = await CREATE(req('POST', { name: 'Caja 2', locationId: 1 }))
  expect(ok.status).toBe(201)
  expect(mockAudit.mock.calls[0][1]).toMatchObject({ action: 'pos.device_create' })
})

it('código de emparejamiento, revocación y periféricos auditados', async () => {
  expect(await (await ACT(req('POST', { action: 'pairing_code' }), { params })).json()).toMatchObject({ code: 'MKP-x-ABCDEFGH' })
  expect((await ACT(req('POST', { action: 'revoke' }), { params })).status).toBe(200)
  expect((await ACT(req('POST', { action: 'otra' }), { params })).status).toBe(400)
  const r = await PATCH(req('PATCH', { peripherals: { printer: { adapter: 'agent', agentUrl: 'http://localhost:9100' } } }), { params })
  expect(await r.json()).toMatchObject({ peripherals: { printer: { adapter: 'agent', agentUrl: 'http://localhost:9100' } } })
  expect(mockAudit.mock.calls.map((c) => c[1].action)).toEqual(['pos.pairing_code', 'pos.device_revoke', 'pos.peripherals'])
})

it('cajero: errores del dominio se devuelven como 400', async () => {
  mockCreateOp.mockRejectedValueOnce(new Error('El PIN es demasiado fácil de adivinar.'))
  const bad = await CREATE_OP(req('POST', { name: 'Ana', pin: '1234' }))
  expect(bad.status).toBe(400)
  expect((await CREATE_OP(req('POST', { name: 'Ana', pin: '4821', role: 'supervisor' }))).status).toBe(201)
  expect(mockCreateOp.mock.calls[1][2]).toMatchObject({ role: 'supervisor', pin: '4821' })
})

it('HU-493 · desemparejar: 409 si hay turno abierto, force lo permite y queda auditado', async () => {
  mockUnpair.mockReset()
    .mockResolvedValueOnce({ ok: false, blocked: 'open_session', message: 'La caja tiene un turno abierto' })
    .mockResolvedValueOnce({ ok: true })
  const blocked = await ACT(req('POST', { action: 'unpair' }), { params })
  expect(blocked.status).toBe(409)
  expect(await blocked.json()).toMatchObject({ blocked: 'open_session' })
  expect(mockUnpair.mock.calls[0][3]).toEqual({ force: false })
  expect((await ACT(req('POST', { action: 'unpair', force: true }), { params })).status).toBe(200)
  expect(mockUnpair.mock.calls[1][3]).toEqual({ force: true })
  expect(mockAudit.mock.calls.map((c) => c[1].action)).toEqual(['pos.device_unpair'])
})

it('HU-494 · aprobar una caja pendiente queda auditado', async () => {
  mockApprove.mockReset().mockResolvedValue(undefined)
  expect((await ACT(req('POST', { action: 'approve' }), { params })).status).toBe(200)
  expect(mockApprove).toHaveBeenCalledWith({}, 't1', 1)
  expect(mockAudit.mock.calls.map((c) => c[1].action)).toEqual(['pos.device_approve'])
})
