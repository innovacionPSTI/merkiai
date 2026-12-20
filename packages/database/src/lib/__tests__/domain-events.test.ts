/** HU-196 · despacho de eventos de dominio (con transporte en memoria). */
import { dispatchDomainEvents, nextEventAttempt, consumerHandles, type DomainEvent, type EventTransport, type DomainEventConsumer } from '../domain-events'

function memTransport(events: DomainEvent[]) {
  const deliveries = new Map<string, { ok: boolean; attempts: number }>()
  const state = new Map<number, { status: string; attempts: number; at?: Date; error?: string }>()
  const tr: EventTransport = {
    claim: async () => events.filter((e) => (state.get(e.id)?.status ?? 'pending') === 'pending').map((e) => ({ ...e, attempts: state.get(e.id)?.attempts ?? e.attempts })),
    delivered: async (id) => new Set([...deliveries].filter(([k, v]) => k.startsWith(`${id}:`) && v.ok).map(([k]) => k.split(':')[1])),
    recordDelivery: async (e, c, ok) => { const k = `${e.id}:${c}`; deliveries.set(k, { ok, attempts: (deliveries.get(k)?.attempts ?? 0) + 1 }) },
    complete: async (e) => { state.set(e.id, { status: 'done', attempts: e.attempts }) },
    retry: async (e, attempts, at, error) => { state.set(e.id, { status: 'retry', attempts, at, error }) },
    dead: async (e, attempts, error) => { state.set(e.id, { status: 'dead', attempts, error }) },
  }
  return { tr, deliveries, state, reopen: (id: number) => { const s = state.get(id)!; state.set(id, { ...s, status: 'pending' }) } }
}
const ev = (id: number, type: string): DomainEvent => ({ id, tenant_id: 't1', type, aggregate_type: 'order', aggregate_id: 'A-1', payload: { order_id: id, order_number: 'A-1', product_id: id }, correlation_id: 'req-1', attempts: 0, created_at: '' })

describe('consumerHandles / nextEventAttempt', () => {
  it('tipos exactos, prefijos y comodín', () => {
    expect(consumerHandles({ handles: ['order.*'] }, 'order.paid')).toBe(true)
    expect(consumerHandles({ handles: ['order.paid'] }, 'order.refunded')).toBe(false)
    expect(consumerHandles({ handles: ['*'] }, 'product.updated')).toBe(true)
  })
  it('backoff 1 min, 5 min… y luego sin más intentos', () => {
    const now = new Date('2026-12-20T00:00:00Z')
    expect(nextEventAttempt(1, now)!.toISOString()).toBe('2026-12-20T00:01:00.000Z')
    expect(nextEventAttempt(5, now)!.toISOString()).toBe('2026-12-20T12:00:00.000Z')
    expect(nextEventAttempt(6, now)).toBeNull()
  })
})

describe('dispatchDomainEvents', () => {
  it('entrega a los consumidores suscritos y marca el evento como hecho', async () => {
    const seen: string[] = []
    const consumers: DomainEventConsumer[] = [
      { name: 'a', handles: ['order.*'], handle: async (e, ctx) => { seen.push(`a:${e.type}:${ctx.correlationId}`) } },
      { name: 'b', handles: ['product.updated'], handle: async () => { seen.push('b') } },
    ]
    const m = memTransport([ev(1, 'order.paid')])
    const r = await dispatchDomainEvents(m.tr, 't1', consumers)
    expect(r).toEqual({ claimed: 1, done: 1, retried: 0, dead: 0, deliveries: 1 })
    expect(seen).toEqual(['a:order.paid:req-1'])
  })
  it('si un consumidor falla solo él se reintenta; el otro no se repite', async () => {
    let aCalls = 0, bCalls = 0, failB = true
    const consumers: DomainEventConsumer[] = [
      { name: 'a', handles: ['*'], handle: async () => { aCalls++ } },
      { name: 'b', handles: ['*'], handle: async () => { bCalls++; if (failB) throw new Error('caído') } },
    ]
    const m = memTransport([ev(7, 'order.paid')])
    const r1 = await dispatchDomainEvents(m.tr, 't1', consumers, { now: () => new Date('2026-12-20T00:00:00Z') })
    expect(r1).toMatchObject({ done: 0, retried: 1 })
    expect(m.state.get(7)).toMatchObject({ status: 'retry', attempts: 1, error: 'b: caído' })
    failB = false; m.reopen(7)
    const r2 = await dispatchDomainEvents(m.tr, 't1', consumers)
    expect(r2).toMatchObject({ done: 1 })
    expect(aCalls).toBe(1)
    expect(bCalls).toBe(2)
  })
  it('tras agotar los intentos queda «dead»', async () => {
    const m = memTransport([{ ...ev(9, 'order.paid'), attempts: 5 }])
    const r = await dispatchDomainEvents(m.tr, 't1', [{ name: 'x', handles: ['*'], handle: async () => { throw new Error('no') } }])
    expect(r).toMatchObject({ dead: 1 })
    expect(m.state.get(9)).toMatchObject({ status: 'dead', attempts: 6 })
  })
})
