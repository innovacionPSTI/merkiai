import { isBackupDue, backupsToPrune, normalizeBackupSettings, backupSummary, createBackup, listTenantsDueForBackup } from '../site-backups'
import { parseSitePackage } from '../site-package'

const now = new Date('2026-12-20T08:30:00Z')
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString()

describe('HU-133 · respaldos programados', () => {
  it('vencimiento diario y semanal', () => {
    expect(isBackupDue('off', null, now)).toBe(false)
    expect(isBackupDue('daily', null, now)).toBe(true)
    expect(isBackupDue('daily', hoursAgo(10), now)).toBe(false)
    expect(isBackupDue('daily', hoursAgo(23), now)).toBe(true)
    expect(isBackupDue('weekly', hoursAgo(24 * 5), now)).toBe(false)
    expect(isBackupDue('weekly', hoursAgo(24 * 6.6), now)).toBe(true)
  })
  it('retención conserva los más nuevos (mínimo 1)', () => {
    const rows = [hoursAgo(1), hoursAgo(50), hoursAgo(25), hoursAgo(75)].map((created_at, id) => ({ id, created_at }))
    expect(backupsToPrune(rows, 2).map((r) => r.id)).toEqual([1, 3])
    expect(backupsToPrune(rows, 0).map((r) => r.id)).toEqual([2, 1, 3])
  })
  it('normaliza la configuración', () => {
    expect(normalizeBackupSettings({ schedule: 'daily', retention: '90' })).toEqual({ schedule: 'daily', retention: 60 })
    expect(normalizeBackupSettings({ schedule: 'cada hora', retention: 'x' })).toEqual({ schedule: 'off', retention: 7 })
  })
  it('un respaldo completo se puede restaurar como sitio', () => {
    const site = { kind: 'merkiai.site', schema_version: 1, pages: [{}, {}], collections: [{}], nav: [], saved_blocks: [], store_config: {} }
    const backup = { kind: 'merkiai.backup', schema_version: 1, site, data: { products: [1, 2, 3], orders: [], customers: [1] } }
    expect(parseSitePackage(backup).pages).toHaveLength(2)
    expect(backupSummary(backup as never)).toEqual({ pages: 2, collections: 1, products: 3, orders: 0, customers: 1 })
  })
})

// Doble mínimo de Supabase: tablas en memoria + storage.
function fakeDb(state: { rows: any[]; files: Record<string, string>; config: any[] }) {
  const table = (name: string) => {
    const filters: Array<(r: any) => boolean> = []
    let op: 'select' | 'insert' | 'update' | 'delete' = 'select'
    let payload: any = null
    let order: { col: string; asc: boolean } | null = null
    let limit = Infinity
    const src = () => (name === 'site_backups' ? state.rows : name === 'store_config' ? state.config : [])
    const run = () => {
      if (op === 'insert') { const r = { id: state.rows.length + 1, created_at: new Date(Date.now() + state.rows.length).toISOString(), ...payload }; state.rows.push(r); return [r] }
      let rows = src().filter((r) => filters.every((f) => f(r)))
      if (op === 'delete') { for (const r of rows) state.rows.splice(state.rows.indexOf(r), 1); return [] }
      if (op === 'update') { rows.forEach((r) => Object.assign(r, payload)); return rows }
      if (order) rows = [...rows].sort((a, b) => (a[order!.col] < b[order!.col] ? -1 : 1) * (order!.asc ? 1 : -1))
      return rows.slice(0, limit)
    }
    const q: any = {
      select: () => q, insert: (p: any) => { op = 'insert'; payload = p; return q }, update: (p: any) => { op = 'update'; payload = p; return q }, delete: () => { op = 'delete'; return q },
      eq: (c: string, v: any) => { filters.push((r) => r[c] === v); return q }, neq: (c: string, v: any) => { filters.push((r) => r[c] !== v); return q },
      order: (col: string, o: { ascending: boolean }) => { order = { col, asc: o.ascending }; return q }, limit: (n: number) => { limit = n; return q },
      single: async () => ({ data: run()[0] ?? null, error: null }), maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      then: (res: any) => res({ data: run(), error: null }),
    }
    return q
  }
  return {
    from: table,
    storage: { from: () => ({
      upload: async (path: string, body: Uint8Array) => { state.files[path] = new TextDecoder().decode(body); return { error: null } },
      remove: async (paths: string[]) => { paths.forEach((p) => delete state.files[p]); return { error: null } },
    }) },
  } as any
}

jest.mock('../site-package', () => ({ ...jest.requireActual('../site-package'), exportSite: async () => ({ kind: 'merkiai.site', schema_version: 1, pages: [], collections: [], nav: [], saved_blocks: [], store_config: {} }) }))
jest.mock('../admin-products', () => ({ listProductsForExport: async () => ({ data: [{ slug: 'a' }] }) }))
jest.mock('../admin-site-snapshot', () => ({ listOrdersForBackup: async () => [], listCustomersForBackup: async () => [{ email: 'c@x.co' }] }))

describe('HU-133 · crear respaldo con retención', () => {
  it('sube el archivo a la carpeta de la tienda, lo registra y poda', async () => {
    const state = { rows: [] as any[], files: {} as Record<string, string>, config: [{ tenant_id: 't1', backup_schedule: 'daily', backup_retention: 2 }] }
    const db = fakeDb(state)
    for (let i = 0; i < 3; i++) await createBackup(db, 't1', { trigger: 'scheduled' })
    expect(state.rows).toHaveLength(2)
    expect(Object.keys(state.files)).toHaveLength(2)
    expect(Object.keys(state.files).every((p) => p.startsWith('t1/backups/'))).toBe(true)
    const file = JSON.parse(Object.values(state.files)[0])
    expect(file.kind).toBe('merkiai.backup')
    expect(state.rows[0].summary).toEqual({ pages: 0, collections: 0, products: 1, orders: 0, customers: 1 })
  })
  it('lista tiendas con respaldo vencido', async () => {
    const state = { rows: [{ tenant_id: 't2', created_at: new Date().toISOString() }] as any[], files: {}, config: [
      { tenant_id: 't1', backup_schedule: 'daily', backup_retention: 3 }, { tenant_id: 't2', backup_schedule: 'daily', backup_retention: 3 }, { tenant_id: 't3', backup_schedule: 'off', backup_retention: 3 },
    ] }
    expect(await listTenantsDueForBackup(fakeDb(state))).toEqual([{ tenantId: 't1', retention: 3 }])
  })
})
