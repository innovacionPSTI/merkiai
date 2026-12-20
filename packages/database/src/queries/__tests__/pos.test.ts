import {
  newPosDeviceToken, tenantFromPosToken, newPairingCode, tenantFromPairingCode, validatePin, hashPin, posLimitCheck,
  normalizePeripherals, summarizePosSales, processPosEvents, isSupportedPosContract, sha256, unpairPosDevice, updatePosOperator,
} from '../pos'
import { pbkdf2Sync } from 'crypto'

const T = '11111111-2222-3333-4444-555555555555'

describe('E25 · credenciales', () => {
  it('token y código llevan el tenant y se validan', () => {
    const tok = newPosDeviceToken(T)
    expect(tenantFromPosToken(tok)).toBe(T)
    expect(tenantFromPosToken('pos_x_y')).toBeNull()
    const code = newPairingCode(T)
    expect(code).toMatch(/^MKP-[0-9a-f]{32}-[A-Z2-9]{8}$/)
    expect(tenantFromPairingCode(code)).toBe(T)
    expect(tenantFromPairingCode('MKP-123')).toBeNull()
  })
  it('PIN: formato y derivación compatible con PBKDF2 de WebCrypto', () => {
    expect(validatePin('12')).toMatch(/dígitos/)
    expect(validatePin('1111')).toMatch(/fácil/)
    expect(validatePin('1234')).toMatch(/fácil/)
    expect(validatePin('4821')).toBeNull()
    const salt = Buffer.from('saltsaltsaltsalt').toString('base64')
    expect(hashPin('4821', salt, 1000)).toBe(pbkdf2Sync('4821', Buffer.from('saltsaltsaltsalt'), 1000, 32, 'sha256').toString('base64'))
  })
  it('contrato soportado', () => { expect(isSupportedPosContract(1)).toBe(true); expect(isSupportedPosContract(0)).toBe(false) })
})

describe('E25 · plan y configuración', () => {
  it('límites por caja y por sede (las revocadas no cuentan)', () => {
    const devs = [{ status: 'active', location_id: 1 }, { status: 'revoked', location_id: 2 }] as const
    expect(posLimitCheck([...devs], 1, { maxDevices: 2, maxLocations: 1 })).toBeNull()
    expect(posLimitCheck([...devs], 2, { maxDevices: 2, maxLocations: 1 })).toMatch(/sede/)
    expect(posLimitCheck([...devs, { status: 'active', location_id: 1 }], 1, { maxDevices: 2, maxLocations: null })).toMatch(/caja/)
  })
  it('periféricos: solo agentes locales y valores conocidos', () => {
    expect(normalizePeripherals({ printer: { adapter: 'agent', width: 32, agentUrl: 'http://localhost:9100/print' }, scanner: { adapter: 'camera' } })).toEqual({
      printer: { adapter: 'agent', width: 32, agentUrl: 'http://localhost:9100/print' }, drawer: { adapter: 'none', agentUrl: undefined }, scanner: { adapter: 'camera' }, scale: { adapter: 'none', baudRate: 9600 }, terminal: { adapter: 'none', agentUrl: undefined } })
    expect(normalizePeripherals({ printer: { adapter: 'agent', agentUrl: 'https://evil.example.com' } }).printer?.agentUrl).toBeUndefined()
    // HU-510 · báscula serie: velocidades conocidas y comando corto sin caracteres raros.
    expect(normalizePeripherals({ scale: { adapter: 'serial', baudRate: 4800, command: 'W' } }).scale).toEqual({ adapter: 'serial', baudRate: 4800, command: 'W' })
    expect(normalizePeripherals({ scale: { adapter: 'serial', baudRate: 123, command: 'W;rm' } }).scale).toEqual({ adapter: 'serial', baudRate: 9600 })
  })
  it('tablero: ventas por caja, cajero y sede', () => {
    const s = summarizePosSales([
      { total: 100, pos_device_id: 1, pos_operator_id: 7, fulfillment_location_id: 3 },
      { total: 50, pos_device_id: 2, pos_operator_id: 7, fulfillment_location_id: 3 },
    ], { devices: new Map([[1, 'C01']]), operators: new Map([[7, 'Ana']]) })
    expect(s).toMatchObject({ sales: 150, tickets: 2, avgTicket: 75 })
    expect(s.byDevice[0]).toEqual({ deviceId: 1, name: 'C01', sales: 100, tickets: 1 })
    expect(s.byOperator).toEqual([{ operatorId: 7, name: 'Ana', sales: 150, tickets: 2 }])
  })
  it('HU-483 · por asesor: usa el asesor y, si no hay, el cajero', () => {
    const s = summarizePosSales([
      { total: 100, pos_device_id: 1, pos_operator_id: 7, salesperson_id: 8, fulfillment_location_id: 3 },
      { total: 50, pos_device_id: 1, pos_operator_id: 7, salesperson_id: null, fulfillment_location_id: 3 },
    ], { devices: new Map(), operators: new Map([[7, 'Ana'], [8, 'Luis']]) })
    expect(s.bySalesperson).toEqual([{ operatorId: 8, name: 'Luis', sales: 100, tickets: 1 }, { operatorId: 7, name: 'Ana', sales: 50, tickets: 1 }])
  })
})

describe('E25 · sincronización idempotente', () => {
  type Row = Record<string, unknown>
  function fakeDb(state: { events: Row[]; sessions: Row[]; operators: Row[] }) {
    const inserts: Array<{ table: string; row: Row }> = []
    const from = (table: string) => {
      const filters: Array<[string, unknown]> = []
      let insertRow: Row | null = null
      const rows = () => (table === 'pos_sync_events' ? state.events : table === 'cash_sessions' ? state.sessions : table === 'pos_operators' ? state.operators : [])
      const match = () => rows().find((r) => filters.every(([k, v]) => k === 'tenant_id' || r[k] === v)) ?? null
      const q: Record<string, unknown> = {
        select: () => q, eq: (k: string, v: unknown) => { filters.push([k, v]); return q },
        maybeSingle: async () => ({ data: match(), error: null }),
        insert: (r: Row) => { insertRow = r; inserts.push({ table, row: r }); if (table === 'pos_sync_events') state.events.push(r); if (table === 'cash_sessions') state.sessions.push({ ...r, id: 50, status: 'open' }); return q },
        single: async () => ({ data: { id: 50, ...(insertRow ?? {}) }, error: null }),
        then: (res: (v: unknown) => void) => res({ error: null }),
      }
      return q
    }
    return { db: { from } as never, inserts }
  }
  const device = { id: 9, name: 'Caja 1', prefix: 'C01', locationId: 3, tenantId: T, status: 'active', peripherals: {}, dataKey: 'k' }
  const ev = (id: string, type: string, payload: unknown) => ({ eventId: id, type, occurredAt: '2026-12-05T10:00:00Z', payload }) as never

  it('abre caja, rechaza cajero desconocido y devuelve duplicado en el reintento', async () => {
    const { db, inserts } = fakeDb({ events: [], sessions: [], operators: [{ id: 1, name: 'Ana', role: 'cashier' }] })
    const id1 = '00000000-0000-4000-8000-000000000001', id2 = '00000000-0000-4000-8000-000000000002'
    const r = await processPosEvents(db, device, [
      ev(id1, 'cash_open', { sessionRef: 's1', operatorId: 1, openingFloat: 100000 }),
      ev(id2, 'cash_open', { sessionRef: 's2', operatorId: 99, openingFloat: 0 }),
      ev('bad', 'cash_open', {}),
    ])
    expect(r.map((x) => x.status)).toEqual(['applied', 'rejected', 'rejected'])
    expect(inserts.filter((i) => i.table === 'cash_sessions')).toHaveLength(1)
    const again = await processPosEvents(db, device, [ev(id1, 'cash_open', { sessionRef: 's1', operatorId: 1, openingFloat: 100000 })])
    expect(again[0].status).toBe('duplicate')
    expect(inserts.filter((i) => i.table === 'cash_sessions')).toHaveLength(1)
  })
  it('una falla transitoria detiene el lote sin guardar el evento (se reintenta)', async () => {
    const { db } = fakeDb({ events: [], sessions: [], operators: [] })
    const broken = { ...db as object, from: (table: string) => { if (table === 'pos_operators') throw new Error('timeout'); return (db as { from: (t: string) => unknown }).from(table) } } as never
    const r = await processPosEvents(broken, device, [
      ev('00000000-0000-4000-8000-000000000003', 'cash_open', { sessionRef: 's3', operatorId: 1, openingFloat: 0 }),
      ev('00000000-0000-4000-8000-000000000004', 'cash_open', { sessionRef: 's4', operatorId: 1, openingFloat: 0 }),
    ])
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ status: 'error' })
  })
  describe('HU-480 · cambio: validaciones antes de registrar', () => {
    const sale = { ticket: 'C01-000002', sessionRef: 's1', operatorId: 1, lines: [{ variantId: 2, name: 'Tenis 41', qty: 1, unitPrice: 100, listPrice: 100 }], discount: 0, tip: 0, tenders: [{ method: 'exchange_credit', amount: 100 }], catalogVersion: 'v' }
    const original = { id: 70, order_number: 'MK-1', total: 100, tip_amount: 0, refunded_amount: 0, items: [{ variant_id: 1, qty: 1, price: 100 }], client_ref: 'orig' }
    function exDb(orders: Row[]) {
      const base = fakeDb({ events: [], sessions: [], operators: [{ id: 1, name: 'Ana', role: 'cashier' }, { id: 2, name: 'Sup', role: 'supervisor' }] })
      const from = (table: string) => {
        if (table !== 'orders') return (base.db as unknown as { from: (t: string) => unknown }).from(table)
        const f: Array<[string, unknown]> = []
        const q: Record<string, unknown> = {
          select: () => q, eq: (k: string, v: unknown) => { f.push([k, v]); return q },
          maybeSingle: async () => ({ data: orders.find((o) => f.every(([k, v]) => k === 'tenant_id' || o[k] === v)) ?? null, error: null }),
        }
        return q
      }
      return { from } as never
    }
    const id = '00000000-0000-4000-8000-0000000000e1'
    it('rechaza si la venta original no existe', async () => {
      const [r] = await processPosEvents(exDb([]), device, [ev(id, 'exchange', { sale, originalRef: 'x', returnLines: [{ variantId: 1, qty: 1 }], credit: 100, leftover: 0, reason: 'talla' })])
      expect(r).toMatchObject({ status: 'rejected', reason: 'venta original no encontrada' })
    })
    it('rechaza un crédito mayor que lo devuelto', async () => {
      const big = { ...sale, tenders: [{ method: 'exchange_credit', amount: 150 }] }
      const [r] = await processPosEvents(exDb([original]), device, [ev(id, 'exchange', { sale: big, originalRef: 'orig', returnLines: [{ variantId: 1, qty: 1 }], credit: 150, leftover: 0, reason: 'talla' })])
      expect(r).toMatchObject({ status: 'rejected', reason: 'el crédito supera el valor de lo devuelto' })
    })
    it('devolver dinero en un cambio exige supervisor', async () => {
      const cheap = { ...sale, lines: [{ ...sale.lines[0], unitPrice: 60, listPrice: 60 }], tenders: [{ method: 'exchange_credit', amount: 60 }] }
      const [r] = await processPosEvents(exDb([original]), device, [ev(id, 'exchange', { sale: cheap, originalRef: 'orig', returnLines: [{ variantId: 1, qty: 1 }], credit: 100, leftover: 40, leftoverMethod: 'cash', reason: 'talla' })])
      expect(r).toMatchObject({ status: 'rejected', reason: 'devolver dinero en un cambio requiere supervisor' })
    })
  })

  describe('HU-457 · cartera en la caja', () => {
    const base = { ticket: 'C01-000003', sessionRef: 's1', operatorId: 1, lines: [{ variantId: 2, name: 'Tenis', qty: 1, unitPrice: 100, listPrice: 100 }], discount: 0, tip: 0, tenders: [{ method: 'credit', amount: 100 }], catalogVersion: 'v' }
    const db = () => fakeDb({ events: [], sessions: [{ client_ref: 's1', id: 5, status: 'open', opening_float: 0 }], operators: [{ id: 1, name: 'Ana', role: 'cashier' }] }).db
    it('sin cartera en el plan, la venta a crédito se rechaza', async () => {
      const [r] = await processPosEvents(db(), device, [ev('00000000-0000-4000-8000-0000000000c1', 'sale', base)])
      expect(r).toMatchObject({ status: 'rejected', reason: 'el plan no incluye ventas a crédito' })
    })
    it('a crédito exige cliente', async () => {
      const [r] = await processPosEvents(db(), device, [ev('00000000-0000-4000-8000-0000000000c2', 'sale', base)], { credit: true })
      expect(r).toMatchObject({ status: 'rejected', reason: 'la venta a crédito requiere un cliente' })
    })
    it('abonos y apartados exigen cartera en el plan', async () => {
      const [a, b] = await processPosEvents(db(), device, [
        ev('00000000-0000-4000-8000-0000000000c3', 'receivable_payment', { customerId: 'c', amount: 10, method: 'cash', sessionRef: 's1', operatorId: 1 }),
        ev('00000000-0000-4000-8000-0000000000c4', 'layaway', { customerId: 'c', lines: [{ variantId: 1, name: 'x', qty: 1, unitPrice: 10 }], advance: 0, method: 'cash', sessionRef: 's1', operatorId: 1 }),
      ])
      expect(a).toMatchObject({ status: 'rejected', reason: 'el plan no incluye cartera' })
      expect(b).toMatchObject({ status: 'rejected', reason: 'el plan no incluye apartados' })
    })
    it('abono: monto inválido se rechaza', async () => {
      const [r] = await processPosEvents(db(), device, [ev('00000000-0000-4000-8000-0000000000c5', 'receivable_payment', { customerId: 'c', amount: 0, method: 'cash', sessionRef: 's1', operatorId: 1 })], { credit: true })
      expect(r).toMatchObject({ status: 'rejected', reason: 'monto inválido' })
    })
  })

  describe('HU-485 · saldo a favor y tarjetas en la caja', () => {
    const db = () => fakeDb({ events: [], sessions: [{ client_ref: 's1', id: 5, status: 'open', opening_float: 0 }], operators: [{ id: 1, name: 'Ana', role: 'cashier' }] }).db
    it('un canje sin referencia se rechaza', async () => {
      const sale = { ticket: 'C01-000004', sessionRef: 's1', operatorId: 1, lines: [{ variantId: 2, name: 'x', qty: 1, unitPrice: 100, listPrice: 100 }], discount: 0, tip: 0, tenders: [{ method: 'store_credit', amount: 100 }], catalogVersion: 'v' }
      const [r] = await processPosEvents(db(), device, [ev('00000000-0000-4000-8000-0000000000d1', 'sale', sale)])
      expect(r).toMatchObject({ status: 'rejected', reason: 'canje de saldo o tarjeta sin referencia' })
    })
    it('anular un canje que no existe no devuelve nada', async () => {
      const [r] = await processPosEvents(db(), device, [ev('00000000-0000-4000-8000-0000000000d2', 'value_void', { key: '00000000-0000-4000-8000-0000000000ff', giftAmount: 0, creditAmount: 50, customerId: 'c', operatorId: 1 })])
      expect(r).toMatchObject({ status: 'applied', data: { voided: false } })
    })
  })

  it('hash estable', () => { expect(sha256('a')).toHaveLength(64) })
})

describe('HU-493 · desemparejar caja', () => {
  type Row = Record<string, unknown>
  function fakeDb(device: Row | null, openSessions: Row[]) {
    const updates: Array<{ table: string; patch: Row }> = []
    const deletes: string[] = []
    const from = (table: string) => {
      const q: Record<string, unknown> = {
        select: () => q, eq: () => q, is: () => q, limit: () => q,
        maybeSingle: async () => ({ data: table === 'pos_devices' ? device : null, error: null }),
        update: (patch: Row) => { updates.push({ table, patch }); return q },
        delete: () => { deletes.push(table); return q },
        then: (res: (v: unknown) => void) => res({ data: table === 'cash_sessions' ? openSessions : [], error: null }),
      }
      return q
    }
    return { db: { from } as never, updates, deletes }
  }

  it('pasa a «Sin emparejar» y anula los códigos sin usar', async () => {
    const f = fakeDb({ id: 4, status: 'active', pending_events: 0 }, [])
    expect(await unpairPosDevice(f.db, T, 4)).toEqual({ ok: true })
    expect(f.updates).toEqual([{ table: 'pos_devices', patch: { status: 'pending', paired_at: null } }])
    expect(f.deletes).toEqual(['pos_pairing_codes'])
  })
  it('bloquea con turno abierto o pendientes, salvo force', async () => {
    const open = fakeDb({ id: 4, status: 'active', pending_events: 0 }, [{ id: 1 }])
    expect(await unpairPosDevice(open.db, T, 4)).toMatchObject({ ok: false, blocked: 'open_session' })
    expect(open.updates).toHaveLength(0)
    const pend = fakeDb({ id: 4, status: 'active', pending_events: 3 }, [])
    expect(await unpairPosDevice(pend.db, T, 4)).toMatchObject({ ok: false, blocked: 'pending_events' })
    expect(await unpairPosDevice(pend.db, T, 4, { checkPending: false })).toEqual({ ok: true })
    const forced = fakeDb({ id: 4, status: 'active', pending_events: 3 }, [{ id: 1 }])
    expect(await unpairPosDevice(forced.db, T, 4, { force: true })).toEqual({ ok: true })
  })
  it('no aplica a cajas revocadas o ya sin emparejar', async () => {
    await expect(unpairPosDevice(fakeDb({ id: 4, status: 'revoked' }, []).db, T, 4)).rejects.toThrow(/revocada/)
    await expect(unpairPosDevice(fakeDb({ id: 4, status: 'pending' }, []).db, T, 4)).rejects.toThrow(/sin emparejar/)
    await expect(unpairPosDevice(fakeDb(null, []).db, T, 4)).rejects.toThrow(/no encontrada/)
  })
})

describe('HU-495 · editar cajero', () => {
  function fakeDb(current: Record<string, unknown> | null) {
    const updates: Array<Record<string, unknown>> = []
    const from = () => {
      const q: Record<string, unknown> = {
        select: () => q, eq: () => q,
        maybeSingle: async () => ({ data: current, error: null }),
        update: (patch: Record<string, unknown>) => { updates.push(patch); return q },
        then: (res: (v: unknown) => void) => res({ error: null }),
      }
      return q
    }
    return { db: { from } as never, updates }
  }
  it('pasar a asesor borra el PIN', async () => {
    const f = fakeDb({ pin_hash: 'h' })
    await updatePosOperator(f.db, T, 1, { role: 'seller' })
    expect(f.updates[0]).toMatchObject({ role: 'seller', pin_salt: null, pin_hash: null })
  })
  it('de asesor a cajero exige PIN', async () => {
    await expect(updatePosOperator(fakeDb({ pin_hash: null }).db, T, 1, { role: 'cashier' })).rejects.toThrow(/PIN/)
    const f = fakeDb({ pin_hash: null })
    await updatePosOperator(f.db, T, 1, { role: 'cashier', pin: '4821' })
    expect(f.updates[0]).toMatchObject({ role: 'cashier' })
    expect(typeof f.updates[0].pin_hash).toBe('string')
  })
  it('sedes y nombre', async () => {
    const f = fakeDb({ pin_hash: 'h' })
    await updatePosOperator(f.db, T, 1, { name: ' Ana ', locationIds: [] })
    expect(f.updates[0]).toMatchObject({ name: 'Ana', location_ids: null })
  })
})
