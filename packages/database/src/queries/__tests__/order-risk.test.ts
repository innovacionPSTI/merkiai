/**
 * HU-145 · riesgo de pedidos: reglas explicables, contexto agregado y niveles.
 */
import { assessOrderRisk, buildRiskContext, addressKey, type RiskOrder } from '../order-risk'

const base = Date.parse('2026-12-05T12:00:00Z')
const iso = (h: number) => new Date(base - h * 3600_000).toISOString()
const addr = { address: 'Calle 10 # 5-20', city: 'Cali', department: 'Valle' }
const order = (id: number, email: string, total: number, hAgo: number, status = 'approved', extra: Partial<RiskOrder> = {}): RiskOrder =>
  ({ id, created_at: iso(hAgo), customer_email: email, total, subtotal: total, payment_status: status, shipping_addr: addr, items: [{ qty: 1 }], ...extra })

const history = Array.from({ length: 20 }, (_, i) => order(100 + i, `cliente${i}@correo.com`, 100, 200 + i, 'approved', { shipping_addr: { address: `Cra ${i}`, city: 'Cali', department: 'Valle' } }))

it('pedido normal: riesgo bajo sin señales', () => {
  const ctx = buildRiskContext(history)
  expect(assessOrderRisk(order(1, 'ana@correo.com', 120, 0), ctx)).toEqual({ score: 0, level: 'low', signals: [] })
})

it('monto atípico + primer pedido + correo temporal → alto, con motivos legibles', () => {
  const ctx = buildRiskContext(history)
  const r = assessOrderRisk(order(2, 'x@mailinator.com', 1200, 0, 'pending'), ctx)
  expect(r.signals.map((s) => s.rule)).toEqual(['amount_outlier', 'first_order_high_value', 'disposable_email'])
  expect(r.signals[0].detail).toBe('Monto 12× la mediana de la tienda')
  expect(r.score).toBe(65); expect(r.level).toBe('high')
})

it('velocidad del correo, pagos rechazados y dirección compartida', () => {
  const recent = [
    ...history,
    order(3, 'b@correo.com', 100, 5, 'rejected'), order(4, 'b@correo.com', 100, 3, 'rejected'), order(5, 'b@correo.com', 100, 1, 'pending'),
    order(6, 'c@correo.com', 100, 30), order(7, 'd@correo.com', 100, 40),
  ]
  const ctx = buildRiskContext(recent)
  const r = assessOrderRisk(recent.find((o) => o.id === 5)!, ctx)
  expect(r.signals.map((s) => s.rule)).toEqual(expect.arrayContaining(['email_velocity', 'rejected_payments', 'shared_address']))
  expect(r.level).toBe('high')
})

it('cantidades a granel y valor almacenado en cliente nuevo → medio', () => {
  const ctx = buildRiskContext(history)
  const r = assessOrderRisk(order(8, 'nuevo@correo.com', 150, 0, 'approved', { items: [{ qty: 25 }], gift_card_amount: 140, subtotal: 150 }), ctx)
  expect(r.signals.map((s) => s.rule)).toEqual(['bulk_quantity', 'stored_value_heavy'])
  expect(r.level).toBe('low')
  expect(r.score).toBe(20)
})

it('clave de dirección normalizada', () => {
  expect(addressKey({ address: 'Cl. 10 #5-20', city: 'Bogotá', department: 'D.C.' })).toBe('cl 10 5 20 bogota d c')
  expect(addressKey(null)).toBe('')
})
