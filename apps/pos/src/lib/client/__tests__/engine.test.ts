/**
 * E25 · motor de la caja: emparejar, réplica con clientes cifrados, cola
 * persistente cifrada, sincronización idempotente (aplicado / rechazado / error),
 * numeración, búsqueda por índice ciego y borrado por revocación.
 */
import { PosEngine } from '../engine'
import { memoryKV } from '../kv'
import { unlockDataKey, verifyPin, b64 } from '../crypto'
import { pbkdf2Sync, randomBytes } from 'crypto'

const DEK = randomBytes(32).toString('base64')
const replica = {
  config: { storeName: 'Tienda', locationId: 3, locationName: 'Centro', currency: 'COP', decimals: 0, pricesIncludeTax: true, maxDiscountPct: 10, dineIn: true, lockAfterMinutes: 5, maxPinAttempts: 5, customerRetentionMonths: 12, peripherals: {}, receiptFooter: '' },
  catalog: [{ variantId: 1, productId: 1, name: 'Café', variantLabel: '', sku: 'C1', barcode: 'C1', price: 5000, stock: 5, allowBackorder: false, category: null, image: null }],
  catalogVersion: 'v1', operators: [], tables: [],
  customers: [{ id: 'c-1', name: 'Ana Pérez', documentType: 'CC', documentNumber: '1.020.304', email: 'ana@x.co', phone: '3001234567', storeCredit: 0, points: 0 }],
  dataKey: DEK,
}

function server(results?: (events: Array<{ eventId: string }>) => unknown, status = 200) {
  const calls: Array<{ url: string; body: unknown; headers: Record<string, string> }> = []
  const http = (async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null
    calls.push({ url, body, headers: (init?.headers ?? {}) as Record<string, string> })
    const json = (s: number, d: unknown) => ({ ok: s >= 200 && s < 300, status: s, json: async () => d }) as Response
    if (url.endsWith('/pair')) return json(200, { token: 'pos_tok', device: { id: 9, name: 'Caja', prefix: 'C01', locationId: 3, tenantId: 't' }, dataKey: DEK })
    if (url.endsWith('/bootstrap')) return json(200, replica)
    if (url.endsWith('/sync')) return json(status, status === 200 ? { results: results ? results(body.events) : body.events.map((e: { eventId: string }) => ({ eventId: e.eventId, status: 'applied' })) } : { error: { code: 'revoked' } })
    return json(404, {})
  }) as unknown as typeof fetch
  return { http, calls }
}

it('empareja, baja la réplica y cifra los clientes (búsqueda exacta y por nombre)', async () => {
  const store = memoryKV()
  const s = server()
  const e = new PosEngine(store, s.http)
  await e.load()
  expect(await e.pair('MKP-x')).toEqual({ ok: true })
  expect(e.paired).toBe(true)
  expect(e.replica?.catalog).toHaveLength(1)
  const raw = JSON.stringify(await store.get('customers'))
  expect(raw).not.toContain('Ana')
  expect(raw).not.toContain('3001234567')
  const keys = (await unlockDataKey(store))!
  expect((await e.searchCustomers(keys, '1020304'))[0]?.name).toBe('Ana Pérez')
  expect((await e.searchCustomers(keys, '300 123 4567'))[0]?.id).toBe('c-1')
  expect(await e.searchCustomers(keys, 'pérez')).toHaveLength(1)
  expect(s.calls[1].headers.authorization).toBe('Bearer pos_tok')
  // El token se guarda cifrado.
  expect(JSON.stringify(await store.get('token'))).not.toContain('pos_tok')
})

it('cola persistente cifrada: aplicado sale de la cola, rechazado se registra, error detiene', async () => {
  const store = memoryKV()
  let mode: 'mixed' | 'all' = 'mixed'
  const s = server((events) => mode === 'all' ? events.map((x) => ({ eventId: x.eventId, status: 'applied' })) : [
    { eventId: events[0].eventId, status: 'applied' },
    { eventId: events[1].eventId, status: 'rejected', reason: 'cajero desconocido' },
    { eventId: events[2].eventId, status: 'error', reason: 'timeout' },
  ])
  const e = new PosEngine(store, s.http)
  await e.load(); await e.pair('MKP-x')
  await e.enqueue('cash_open', { sessionRef: 's', operatorId: 1, openingFloat: 0 })
  await e.enqueue('cash_movement', { x: 1 })
  await e.enqueue('sale', { y: 2 })
  expect(JSON.stringify(await store.get('queue'))).not.toContain('sessionRef')
  // Recarga desde el almacén: la cola persiste.
  const e2 = new PosEngine(store, s.http); await e2.load()
  expect(e2.pending).toBe(3)
  const r = await e2.syncNow()
  expect(r).toEqual({ ok: true, sent: 2, pending: 1 })
  expect(e2.rejected[0]).toMatchObject({ type: 'cash_movement', reason: 'cajero desconocido' })
  mode = 'all'
  expect(await e2.syncNow()).toEqual({ ok: true, sent: 1, pending: 0 })
})

it('sin conexión la venta queda en cola; numeración con el prefijo de la caja', async () => {
  const store = memoryKV()
  const s = server()
  const e = new PosEngine(store, s.http)
  await e.load(); await e.pair('MKP-x')
  expect(await e.nextTicket()).toBe('C01-000001')
  expect(await e.nextTicket()).toBe('C01-000002')
  const offline = new PosEngine(store, (async () => { throw new TypeError('Failed to fetch') }) as unknown as typeof fetch)
  await offline.load()
  await offline.enqueue('sale', { a: 1 })
  expect(await offline.syncNow()).toMatchObject({ ok: false, reason: 'offline', pending: 1 })
})

it('alta de cliente sin conexión y reasignación al id del servidor', async () => {
  const store = memoryKV()
  const s = server((events) => events.map((x) => ({ eventId: x.eventId, status: 'applied', data: { customerId: 'srv-77' } })))
  const e = new PosEngine(store, s.http)
  await e.load(); await e.pair('MKP-x')
  const keys = (await unlockDataKey(store))!
  const c = await e.createCustomer(keys, { name: 'Luis', documentType: 'CC', documentNumber: '999888', operatorId: 1 })
  expect(PosEngine.customerRef(`local:${c.id}`)).toBe(c.id)
  expect((await e.searchCustomers(keys, '999888'))[0]?.id).toBe(`local:${c.id}`)
  await e.syncNow()
  expect((await e.searchCustomers(keys, '999888'))[0]?.id).toBe('srv-77')
})

it('revocación: borra datos y credencial, conserva los pendientes para exportar', async () => {
  const store = memoryKV()
  const s = server(undefined, 403)
  const e = new PosEngine(store, s.http)
  await e.load()
  await (new PosEngine(store, server().http)).pair('MKP-x')
  await e.load()
  await e.enqueue('sale', { a: 1 })
  const r = await e.syncNow()
  expect(r).toMatchObject({ ok: false, reason: 'revoked' })
  expect(e.paired).toBe(false)
  expect(await store.get('customers')).toBeUndefined()
  expect(await store.get('token')).toBeUndefined()
  expect(await store.get('queue')).toBeDefined()
  expect(JSON.parse(e.exportPending()).events).toHaveLength(1)
})

it('PIN: verificación compatible con la derivación del servidor', async () => {
  const salt = randomBytes(16).toString('base64')
  const hash = pbkdf2Sync('4821', Buffer.from(salt, 'base64'), 1000, 32, 'sha256').toString('base64')
  expect(await verifyPin('4821', salt, hash, 1000)).toBe(true)
  expect(await verifyPin('4822', salt, hash, 1000)).toBe(false)
  expect(b64.to(b64.from(salt))).toBe(salt)
})

it('caja local: movimientos, cuentas de mesa y sesión persisten al recargar; descartar pendientes', async () => {
  const store = memoryKV()
  const s = server()
  const e = new PosEngine(store, s.http)
  await e.load(); await e.pair('MKP-x')
  await e.setSession({ ref: 's-1', openedAt: 'x', operatorId: 1, openingFloat: 1000 })
  await e.addMovement({ sessionRef: 's-1', kind: 'out', amount: 200, reason: 'Hielo', at: 'x' })
  await e.saveTabs({ '4': { tableLabel: '4', lines: [{ variantId: 1, name: 'Café', variantLabel: '', qty: 2, unitPrice: 5000, listPrice: 5000, sentQty: 1 }], openedAt: 'x' } })
  const again = new PosEngine(store, s.http)
  await again.load()
  expect(again.session?.ref).toBe('s-1')
  expect(again.movements).toHaveLength(1)
  expect(again.tabs['4'].lines[0].sentQty).toBe(1)
  await again.enqueue('sale', { ticket: 'C01-000001' })
  await again.discardPending()
  expect(again.pending).toBe(0)
  const third = new PosEngine(store, s.http)
  await third.load()
  expect(third.pending).toBe(0)
})

it('HU-493 · desemparejar: exige caja cerrada y cola vacía; luego borra todo', async () => {
  const store = memoryKV()
  const calls: string[] = []
  let unpairStatus = 200
  const http = (async (url: string) => {
    calls.push(url)
    const json = (st: number, d: unknown) => ({ ok: st >= 200 && st < 300, status: st, json: async () => d }) as Response
    if (url.endsWith('/pair')) return json(200, { token: 'pos_tok', device: { id: 9, name: 'Caja', prefix: 'C01', locationId: 3, tenantId: 't' }, dataKey: DEK })
    if (url.endsWith('/bootstrap')) return json(200, { ...replica, ticketSeq: 41 })
    if (url.endsWith('/sync')) return json(503, {})
    if (url.endsWith('/device/unpair')) return json(unpairStatus, unpairStatus === 200 ? { ok: true } : { error: { code: 'open_session', message: 'La caja tiene un turno abierto' } })
    return json(404, {})
  }) as unknown as typeof fetch
  const e = new PosEngine(store, http)
  await e.load()
  await e.pair('MKP-x')
  // La numeración continúa la del servidor (re-emparejar no repite tiquetes).
  expect(await e.nextTicket()).toBe('C01-000042')
  await e.setSession({ ref: 's1', openedAt: 'x', openingFloat: 0, operatorId: 1 } as never)
  expect(await e.unpair(1)).toMatchObject({ ok: false, message: expect.stringMatching(/Cierra la caja/) })
  await e.setSession(null)
  await e.enqueue('cash_open', {})
  expect(await e.unpair(1)).toMatchObject({ ok: false, message: expect.stringMatching(/sin sincronizar/) })
  await e.discardPending()
  unpairStatus = 409
  expect(await e.unpair(1)).toMatchObject({ ok: false, message: 'La caja tiene un turno abierto' })
  expect(e.paired).toBe(true)
  unpairStatus = 200
  expect(await e.unpair(1)).toEqual({ ok: true })
  expect(e.paired).toBe(false)
  expect(await store.get('token')).toBeUndefined()
  expect(calls.filter((u) => u.endsWith('/device/unpair'))).toHaveLength(2)
})
