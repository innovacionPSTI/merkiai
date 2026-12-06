import {
  normalizeLoyaltyProgram, pointsForAmount, pointsToCredit, loyaltyReturnRate, validateRedeem, summarizeLoyalty,
  redeemLoyaltyPoints, adjustLoyaltyPoints, getLoyaltyProgram, DEFAULT_LOYALTY_PROGRAM,
} from '../loyalty'

const prog = { enabled: true, spendPerPoint: 1000, pointValue: 10, minRedeemPoints: 100 }

describe('HU-167 · reglas', () => {
  it('normaliza y rechaza reglas inválidas o que devuelven más de lo pagado', () => {
    expect(normalizeLoyaltyProgram({ enabled: true, spendPerPoint: '1000', pointValue: 10, minRedeemPoints: 100 })).toEqual({ ok: true, value: prog })
    expect(normalizeLoyaltyProgram({ spendPerPoint: 0, pointValue: 10, minRedeemPoints: 1 }).ok).toBe(false)
    expect(normalizeLoyaltyProgram({ spendPerPoint: 1.5, pointValue: 1, minRedeemPoints: 1 }).ok).toBe(false)
    expect(normalizeLoyaltyProgram({ spendPerPoint: 10, pointValue: 20, minRedeemPoints: 1 }).ok).toBe(false)
    expect(normalizeLoyaltyProgram({ spendPerPoint: 10, pointValue: 1, minRedeemPoints: 1, enabled: 'si' })).toMatchObject({ ok: true, value: { enabled: false } })
  })
  it('puntos por monto (moneda base) y valor al canjear', () => {
    expect(pointsForAmount(125_900, prog)).toBe(125)
    expect(pointsForAmount(-5, prog)).toBe(0)
    expect(pointsForAmount(50, prog, 0.00025)).toBe(200) // 50 USD a tasa 1 COP = 0.00025 USD → 200.000 COP
    expect(pointsToCredit(150, prog)).toBe(1500)
    expect(loyaltyReturnRate(prog)).toBe(0.01)
  })
  it('valida el canje', () => {
    expect(validateRedeem(100, 500, prog)).toBeNull()
    expect(validateRedeem(99, 500, prog)).toMatch(/mínimo/)
    expect(validateRedeem(600, 500, prog)).toMatch(/suficientes/)
    expect(validateRedeem(1.5, 500, prog)).toMatch(/válida/)
    expect(validateRedeem(100, 500, { ...prog, enabled: false })).toMatch(/activo/)
  })
  it('resume el libro: emitidos, canjeados, reversos, ajustes, saldo y ranking', () => {
    const s = summarizeLoyalty([
      { customer_id: 'a', delta: 300, reason: 'earn' }, { customer_id: 'a', delta: -100, reason: 'redeem' },
      { customer_id: 'b', delta: 50, reason: 'earn' }, { customer_id: 'b', delta: -50, reason: 'reversal' },
      { customer_id: 'c', delta: 20, reason: 'adjust' },
    ], prog)
    expect(s).toMatchObject({ issued: 350, redeemed: 100, reversed: 50, adjusted: 20, outstanding: 220, members: 2, liability: 2200 })
    expect(s.topIds).toEqual([{ customerId: 'a', balance: 200 }, { customerId: 'c', balance: 20 }])
  })
})

describe('HU-167 · capa', () => {
  it('canje: traduce la respuesta de la RPC', async () => {
    const rpc = jest.fn()
      .mockResolvedValueOnce({ data: { ok: true, points: 100, credit: 1000, balance: 50 }, error: null })
      .mockResolvedValueOnce({ data: { ok: false, reason: 'balance', balance: 20 }, error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'x' } })
    const db = { rpc } as never
    const input = { tenantId: 't', customerId: 'c', points: 100, idempotencyKey: 'k-12345678' }
    expect(await redeemLoyaltyPoints(db, input)).toEqual({ ok: true, points: 100, credit: 1000 })
    expect(await redeemLoyaltyPoints(db, input)).toEqual({ ok: false, reason: 'balance', balance: 20 })
    expect(await redeemLoyaltyPoints(db, input)).toEqual({ ok: false, reason: 'error' })
    expect(rpc.mock.calls[0]).toEqual(['redeem_loyalty_points', { p_tenant: 't', p_customer: 'c', p_points: 100, p_idempotency_key: 'k-12345678' }])
  })
  it('ajuste: exige cantidad y motivo', async () => {
    const insert = jest.fn().mockResolvedValue({ error: null })
    const db = { from: () => ({ insert }) } as never
    await expect(adjustLoyaltyPoints(db, 't', { customerId: 'c', delta: 0, note: 'regalo', actor: 'a@b.co' })).rejects.toThrow(/válida/)
    await expect(adjustLoyaltyPoints(db, 't', { customerId: 'c', delta: 5, note: ' ', actor: 'a@b.co' })).rejects.toThrow(/motivo/)
    await adjustLoyaltyPoints(db, 't', { customerId: 'c', delta: -5, note: 'corrección', actor: 'a@b.co' })
    expect(insert).toHaveBeenCalledWith({ tenant_id: 't', customer_id: 'c', delta: -5, reason: 'adjust', note: 'corrección', created_by: 'a@b.co' })
  })
  it('programa: valores por defecto sin fila o con error', async () => {
    const q = (r: unknown) => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => r }) }) }) }) as never
    expect(await getLoyaltyProgram(q({ data: null, error: null }), 't')).toEqual(DEFAULT_LOYALTY_PROGRAM)
    expect(await getLoyaltyProgram(q({ data: null, error: { message: 'no table' } }), 't')).toEqual(DEFAULT_LOYALTY_PROGRAM)
    expect(await getLoyaltyProgram(q({ data: { enabled: true, spend_per_point: 500, point_value: 5, min_redeem_points: 50 }, error: null }), 't'))
      .toEqual({ enabled: true, spendPerPoint: 500, pointValue: 5, minRedeemPoints: 50 })
  })
})
