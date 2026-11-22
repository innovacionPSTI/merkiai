/** HU-296 · series recurrentes y plantillas contra una BD en memoria mínima. */
import { createCampaignWithRecurrence, topUpSeries, cancelSeries, saveCampaignAsTemplate, createCampaignFromTemplate } from '../vip-recurrence'

type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
function fakeDb(tables: Record<string, Row[]>) {
  let nextId = 1
  const from = (table: string) => {
    const rows = (tables[table] ??= [])
    const filters: Array<(r: Row) => boolean> = []
    let op: 'select' | 'update' | 'insert' | 'delete' = 'select'
    let patch: Row = {}
    let inserted: Row[] = []
    const apply = () => {
      if (op === 'insert') return inserted
      const hit = rows.filter((r) => filters.every((f) => f(r)))
      if (op === 'update') hit.forEach((r) => Object.assign(r, patch))
      if (op === 'delete') hit.forEach((r) => rows.splice(rows.indexOf(r), 1))
      return hit
    }
    const q: Record<string, unknown> = {
      select: () => q, order: () => q, limit: () => q,
      eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return q },
      neq: (k: string, v: unknown) => { filters.push((r) => r[k] !== v); return q },
      gt: (k: string, v: string) => { filters.push((r) => String(r[k]) > v); return q },
      update: (p: Row) => { op = 'update'; patch = p; return q },
      delete: () => { op = 'delete'; return q },
      insert: (r: Row | Row[]) => {
        op = 'insert'
        inserted = (Array.isArray(r) ? r : [r]).map((x) => ({ id: nextId++, status: 'scheduled', recurrence: 'none', occurrence_index: 0, series_id: null, ...x }))
        rows.push(...inserted); return q
      },
      maybeSingle: async () => ({ data: apply()[0] ?? null, error: null }),
      single: async () => ({ data: apply()[0] ?? null, error: null }),
      then: (res: (v: unknown) => void) => res({ data: apply(), error: null }),
    }
    return q
  }
  return { from } as never
}

const now = new Date('2026-11-22T00:00:00Z')
const input = {
  name: 'Black Friday VIP', segment_id: 1, starts_at: '2026-11-27T05:00:00.000Z', ends_at: '2026-11-28T05:00:00.000Z',
  offer_percent: 20, quota: null, product_ids: [7], category_ids: [],
}

describe('HU-296 · series y plantillas (BD)', () => {
  it('crea la serie anual con su próxima ocurrencia y el mismo alcance; rellenar es idempotente', async () => {
    const tables: Record<string, Row[]> = {}
    const db = fakeDb(tables)
    const r = await createCampaignWithRecurrence({ ...input, recurrence: 'yearly' }, db, 't', now)
    expect(r.created).toBe(1)
    const camps = tables.vip_campaigns
    expect(camps.map((c) => [c.occurrence_index, c.starts_at, c.series_id])).toEqual([
      [0, '2026-11-27T05:00:00.000Z', r.id], [1, '2027-11-27T05:00:00.000Z', r.id],
    ])
    expect(tables.vip_campaign_scope.filter((s) => s.product_id === 7)).toHaveLength(2)
    expect(await topUpSeries(db, 't', r.id, now)).toBe(0)
  })

  it('detener la serie cancela solo las ocurrencias futuras y no genera más', async () => {
    const tables: Record<string, Row[]> = {}
    const db = fakeDb(tables)
    const r = await createCampaignWithRecurrence({ ...input, recurrence: 'yearly' }, db, 't', now)
    const later = new Date('2026-11-27T12:00:00Z') // la primera ya empezó
    expect(await cancelSeries(db, r.id, later)).toBe(1)
    expect(tables.vip_campaigns.map((c) => c.status)).toEqual(['scheduled', 'cancelled'])
    expect(await topUpSeries(db, 't', r.id, new Date('2027-12-01T00:00:00Z'))).toBe(0)
  })

  it('plantilla: guarda duración/alcance/recurrencia y crea una campaña nueva desde otra fecha', async () => {
    const tables: Record<string, Row[]> = {}
    const db = fakeDb(tables)
    const r = await createCampaignWithRecurrence({ ...input, recurrence: 'yearly' }, db, 't', now)
    const tpl = await saveCampaignAsTemplate(db, 't', r.id)
    expect(tpl.payload).toMatchObject({ duration_minutes: 1440, product_ids: [7], recurrence: 'yearly', offer_percent: 20 })
    const c = await createCampaignFromTemplate(db, 't', tpl.id, '2027-03-10T15:00:00Z', 'Lanzamiento', now)
    const created = tables.vip_campaigns.find((x) => x.id === c.id)!
    expect(created).toMatchObject({ name: 'Lanzamiento', starts_at: '2027-03-10T15:00:00.000Z', ends_at: '2027-03-11T15:00:00.000Z' })
  })
})
