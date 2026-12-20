/** HU-183 · inventario por sede (matriz pura + CSV). */
import { buildLocationInventory, locationInventoryToCsv } from '../operations-report'

const items = [
  { id: 1, key: 'cafe-500', name: 'Café 500 g', item_class: 'terminado', reorder_point: 10 },
  { id: 2, key: 'azucar', name: 'Azúcar', item_class: 'insumo', reorder_point: null },
  { id: 3, key: 'taza', name: 'Taza', item_class: 'terminado', reorder_point: 2 },
]
const rows = [
  { stock_item_id: 1, location_id: 1, available: 25 }, { stock_item_id: 1, location_id: 2, available: '4' },
  { stock_item_id: 2, location_id: 1, available: 0 }, { stock_item_id: 2, location_id: null, available: 3.5 },
  { stock_item_id: 3, location_id: 2, available: 6 },
]

describe('buildLocationInventory', () => {
  it('suma por sede y marca bajos (bajo el mínimo o agotado)', () => {
    const r = buildLocationInventory(items, rows)
    const cafe = r.find((x) => x.key === 'cafe-500')!
    expect(cafe).toMatchObject({ byLocation: { 1: 25, 2: 4 }, total: 29, low: ['2'] })
    expect(r.find((x) => x.key === 'azucar')).toMatchObject({ total: 3.5, low: ['1'] })
    expect(r.find((x) => x.key === 'taza')!.low).toEqual([])
    expect(r[r.length - 1].key).toBe('taza') // los que tienen sedes bajas primero
  })
  it('filtra por sede, clase, texto y solo bajos', () => {
    expect(buildLocationInventory(items, rows, { location: '2' }).map((x) => x.key).sort()).toEqual(['cafe-500', 'taza'])
    expect(buildLocationInventory(items, rows, { itemClass: 'insumo' }).map((x) => x.key)).toEqual(['azucar'])
    expect(buildLocationInventory(items, rows, { q: 'CAF' }).map((x) => x.key)).toEqual(['cafe-500'])
    expect(buildLocationInventory(items, rows, { onlyLow: true }).map((x) => x.key).sort()).toEqual(['azucar', 'cafe-500'])
    expect(buildLocationInventory(items, rows, { onlyLow: true, location: '1' }).map((x) => x.key)).toEqual(['azucar'])
  })
})

describe('locationInventoryToCsv', () => {
  it('una columna por sede, sin sede, total y sedes bajas', () => {
    const csv = locationInventoryToCsv(buildLocationInventory(items, rows, { q: 'azúcar' }), [{ id: 1, name: 'Centro' }, { id: 2, name: 'Norte' }])
    const [head, line] = csv.trim().split('\n')
    expect(head).toBe('clave,nombre,clase,punto_reorden,sede_Centro,sede_Norte,sin_sede,total,sedes_bajas')
    expect(line).toBe('azucar,Azúcar,insumo,,0,0,3.5,3.5,Centro')
  })
})
