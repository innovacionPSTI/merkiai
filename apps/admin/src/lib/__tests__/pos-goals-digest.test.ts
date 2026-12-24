/**
 * @jest-environment node
 *
 * HU-526 · envío del resumen de metas: a quién le llega y qué se omite.
 */
const mockSend = jest.fn(async (..._a: unknown[]) => undefined)
const mockEmailCfg = jest.fn()
jest.mock('@merkiai/database', () => ({
  resolveEmailConfig: (...a: unknown[]) => mockEmailCfg(...a),
  sendRawEmail: (...a: unknown[]) => mockSend(...a),
  listMarkets: async () => [],
  defaultMarket: () => ({ currency: 'COP' }),
  safeLog: jest.fn(),
  listPosGoals: async () => [
    { operatorId: 1, operatorName: 'Ana', target: 1000, net: 500, tickets: 3, progressPct: 50, achieved: false, earned: 25, bonus: 0, hasGoal: true },
    { operatorId: 2, operatorName: 'Luis', target: 1000, net: 100, tickets: 1, progressPct: 10, achieved: false, earned: 5, bonus: 0, hasGoal: true },
    { operatorId: 3, operatorName: 'Sin meta', target: 0, net: 0, tickets: 0, progressPct: 0, achieved: false, earned: 0, bonus: 0, hasGoal: false },
  ],
  listOperatorEmails: async () => new Map([[1, 'ana@x.co'], [3, 'sinmeta@x.co']]),
  listPanelSupervisors: async () => [{ id: 9, email: 'sup@x.co', locationIds: [10] }],
  listPosOperators: async () => [{ id: 1, location_ids: [10] }, { id: 2, location_ids: [20] }, { id: 3, location_ids: [10] }],
  listLocationGoals: async () => ({ rows: [{ locationId: 10, locationName: 'Centro', target: 5000, net: 500, progressPct: 10, achieved: false }, { locationId: 20, locationName: 'Norte', target: null, net: 100, progressPct: 0, achieved: false }], unassignedAdvisorTargets: 0 }),
}))
jest.mock('@merkiai/database/pos', () => jest.requireActual('../../../../../packages/database/src/pos/domain'))

import { sendGoalsDigest } from '../pos-goals-digest'

beforeEach(() => { jest.clearAllMocks(); mockEmailCfg.mockResolvedValue({ apiKey: 'k', fromEmail: 'tienda@x.co', storeName: 'Tienda', provider: 'resend' }) })

it('sin correo de la tienda no envía nada', async () => {
  mockEmailCfg.mockResolvedValue(null)
  expect((await sendGoalsDigest({} as never, 't1', '2026-12', false)).skipped).toMatch(/correo/)
  expect(mockSend).not.toHaveBeenCalled()
})

it('asesores con meta y correo, y el supervisor solo con sus sedes y asesores', async () => {
  const r = await sendGoalsDigest({} as never, 't1', '2026-12', false)
  expect(r).toEqual({ advisors: 1, supervisors: 1, skipped: null, errors: 0 })
  const to = mockSend.mock.calls.map((c) => (c[1] as { to: string }).to)
  expect(to).toEqual(['ana@x.co', 'sup@x.co'])
  const sup = mockSend.mock.calls[1][1] as { html: string }
  expect(sup.html).toContain('Centro')
  expect(sup.html).not.toContain('Norte')
  expect(sup.html).not.toContain('Luis') // asesor de otra sede
})

it('un correo fallido se cuenta y no detiene el resto', async () => {
  mockSend.mockRejectedValueOnce(new Error('smtp'))
  const r = await sendGoalsDigest({} as never, 't1', '2026-11', true)
  expect(r.errors).toBe(1)
  expect(r.supervisors).toBe(1)
})
