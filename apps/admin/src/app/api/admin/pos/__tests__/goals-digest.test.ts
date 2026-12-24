/**
 * @jest-environment node
 *
 * HU-526 · «Enviar ahora» y correo del asesor.
 */
import { NextRequest } from 'next/server'

const mockSendDigest = jest.fn()
const mockAudit = jest.fn(async () => undefined)
const mockSetEmail = jest.fn()
const mockUpdate = jest.fn()
let mockGuard: any = { user: { tenantId: 't1', email: 'a@x.co', role: 'admin' }, db: {} }
jest.mock('@/lib/pos-guard', () => ({ requirePos: () => mockGuard }))
jest.mock('@/lib/pos-goals-digest', () => ({ sendGoalsDigest: (...a: unknown[]) => mockSendDigest(...a) }))
jest.mock('@merkiai/database', () => ({
  logAudit: (...a: unknown[]) => mockAudit(...a),
  setOperatorEmail: (...a: unknown[]) => mockSetEmail(...a),
  updatePosOperator: (...a: unknown[]) => mockUpdate(...a),
}))
jest.mock('@merkiai/database/pos', () => jest.requireActual('../../../../../../../../packages/database/src/pos/domain'))

import { POST } from '../goals/digest/route'
import { PATCH } from '../operators/[id]/route'

beforeEach(() => { jest.clearAllMocks(); mockGuard = { user: { tenantId: 't1', email: 'a@x.co', role: 'admin' }, db: {} } })

describe('POST /api/admin/pos/goals/digest', () => {
  it('valida el mes, envía y audita', async () => {
    expect((await POST(new NextRequest('http://x', { method: 'POST', body: JSON.stringify({ period: 'x' }) }) as any)).status).toBe(400)
    mockSendDigest.mockResolvedValue({ advisors: 3, supervisors: 1, skipped: null, errors: 0 })
    const r = await POST(new NextRequest('http://x', { method: 'POST', body: JSON.stringify({ period: '2020-01' }) }) as any)
    expect(r.status).toBe(200)
    expect(mockSendDigest).toHaveBeenCalledWith({}, 't1', '2020-01', true) // mes pasado → cierre
    expect(mockAudit).toHaveBeenCalledWith({}, expect.objectContaining({ action: 'pos.goals_digest' }))
  })
  it('sin correo de la tienda responde el motivo', async () => {
    mockSendDigest.mockResolvedValue({ advisors: 0, supervisors: 0, skipped: 'La tienda no tiene correo configurado', errors: 0 })
    const r = await POST(new NextRequest('http://x', { method: 'POST', body: JSON.stringify({ period: '2026-12' }) }) as any)
    expect(r.status).toBe(400)
  })
  it('solo quien administra', async () => {
    mockGuard = { error: new Response(null, { status: 403 }) }
    expect((await POST(new NextRequest('http://x', { method: 'POST', body: JSON.stringify({ period: '2026-12' }) }) as any)).status).toBe(403)
  })
})

describe('PATCH /api/admin/pos/operators/[id] · correo', () => {
  const patch = (body: unknown) => PATCH(new NextRequest('http://x', { method: 'PATCH', body: JSON.stringify(body) }) as any, { params: Promise.resolve({ id: '4' }) })
  it('guarda en minúsculas, permite quitarlo y rechaza inválidos', async () => {
    expect((await patch({ email: 'ANA@X.co' })).status).toBe(200)
    expect(mockSetEmail).toHaveBeenCalledWith({}, 't1', 4, 'ana@x.co')
    expect((await patch({ email: '' })).status).toBe(200)
    expect(mockSetEmail).toHaveBeenLastCalledWith({}, 't1', 4, null)
    expect((await patch({ email: 'malo' })).status).toBe(400)
    expect(mockSetEmail).toHaveBeenCalledTimes(2)
  })
})
