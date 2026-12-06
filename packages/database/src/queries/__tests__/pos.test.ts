import {
  newPosDeviceToken, tenantFromPosToken, newPairingCode, tenantFromPairingCode, validatePin, hashPin, posLimitCheck,
  normalizePeripherals, summarizePosSales, processPosEvents, isSupportedPosContract, sha256,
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
      printer: { adapter: 'agent', width: 32, agentUrl: 'http://localhost:9100/print' }, drawer: { adapter: 'none', agentUrl: undefined }, scanner: { adapter: 'camera' } })
    expect(normalizePeripherals({ printer: { adapter: 'agent', agentUrl: 'https://evil.example.com' } }).printer?.agentUrl).toBeUndefined()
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
  it('hash estable', () => { expect(sha256('a')).toHaveLength(64) })
})
