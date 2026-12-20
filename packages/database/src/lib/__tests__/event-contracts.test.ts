import { c } from '../contract'
import { validateEventPayload } from '../event-contracts'
import { dispatchDomainEvents, type DomainEvent, type EventTransport } from '../domain-events'

describe('contratos (HU-195 AC-2)', () => {
  it('valida objetos, opcionales, nulos, enumeraciones y listas', () => {
    const s = c.object({ id: c.number({ int: true }), name: c.string({ min: 1 }), tag: c.enum(['a', 'b'] as const).optional(), note: c.string().nullable(), xs: c.array(c.number()) })
    expect(s.safeParse({ id: 1, name: 'x', note: null, xs: [1, 2], extra: true })).toEqual({ success: true, data: { id: 1, name: 'x', note: null, xs: [1, 2], extra: true } })
    expect(s.safeParse({ id: 1.5, name: 'x', note: null, xs: [] })).toMatchObject({ success: false, error: 'id: se esperaba un entero' })
    expect(s.safeParse({ id: 1, name: '', note: null, xs: [] })).toMatchObject({ success: false })
    expect(s.safeParse({ id: 1, name: 'x', tag: 'z', note: null, xs: [] })).toMatchObject({ success: false, error: expect.stringContaining('tag') })
    expect(s.safeParse({ id: 1, name: 'x', note: null, xs: ['q'] })).toMatchObject({ success: false, error: expect.stringContaining('xs[0]') })
    expect(() => s.parse('no')).toThrow('Contrato inválido')
    expect(c.number().parse('12')).toBe(12)
  })
  it('contratos de eventos: pedido y producto', () => {
    expect(validateEventPayload('order.paid', { order_id: 3, order_number: 'MK-1', channel: 'web', total: 1000 })).toEqual({ ok: true })
    expect(validateEventPayload('order.paid', { order_number: 'MK-1' })).toMatchObject({ ok: false })
    expect(validateEventPayload('product.updated', { product_id: 9, active: true, created: false })).toEqual({ ok: true })
    expect(validateEventPayload('otro.tipo', 'lo que sea')).toEqual({ ok: true })
  })
  it('el despachador no entrega un evento que rompe su contrato y lo deja «dead»', async () => {
    const ev: DomainEvent = { id: 1, tenant_id: 't', type: 'order.paid', aggregate_type: 'order', aggregate_id: 'MK-1', payload: { nope: true }, correlation_id: null, attempts: 0, created_at: '' }
    const dead = jest.fn(async () => undefined)
    const transport: EventTransport = { claim: async () => [ev], delivered: async () => new Set(), recordDelivery: jest.fn(async () => undefined), complete: jest.fn(async () => undefined), retry: jest.fn(async () => undefined), dead }
    const handle = jest.fn(async () => undefined)
    const r = await dispatchDomainEvents(transport, 't', [{ name: 'x', handles: ['order.*'], handle }])
    expect(handle).not.toHaveBeenCalled()
    expect(dead).toHaveBeenCalledWith(ev, 1, expect.stringContaining('contrato order.paid'))
    expect(r.dead).toBe(1)
  })
})
