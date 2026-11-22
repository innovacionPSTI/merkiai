import { chooseFulfillmentLocation, normalizePlace, covers } from '../fulfillment-routing'

const loc = (id: number, city: string | null, department: string | null, is_default = false) => ({ id, city, department, is_default })
const avail = (entries: Array<[number, number, number]>) => new Map(entries.map(([item, l, q]) => [`${item}:${l}`, q]))

describe('HU-179 · ruteo de fulfillment (puro)', () => {
  const sedes = [loc(1, 'Bogotá', 'Cundinamarca', true), loc(2, 'Medellín', 'Antioquia'), loc(3, 'Envigado', 'Antioquia')]
  const needs = [{ stock_item_id: 10, qty_base: 2 }]

  it('normaliza tildes y signos', () => {
    expect(normalizePlace('Bogotá D.C.')).toBe('bogota d c')
    expect(normalizePlace(null)).toBe('')
  })

  it('prefiere la sede de la misma ciudad que cubre todo', () => {
    const d = chooseFulfillmentLocation(sedes, needs, avail([[10, 1, 5], [10, 2, 5], [10, 3, 5]]), { city: 'medellin', department: 'Antioquia' })
    expect(d).toEqual({ locationId: 2, routing: 'auto' })
  })

  it('sin misma ciudad, el mismo departamento gana a la predeterminada', () => {
    const d = chooseFulfillmentLocation(sedes, needs, avail([[10, 1, 5], [10, 3, 5]]), { city: 'Itagüí', department: 'antioquia' })
    expect(d.locationId).toBe(3)
  })

  it('la cercana sin stock suficiente no se elige', () => {
    const d = chooseFulfillmentLocation(sedes, needs, avail([[10, 1, 5], [10, 2, 1]]), { city: 'Medellín', department: 'Antioquia' })
    expect(d).toEqual({ locationId: 1, routing: 'auto' })
  })

  it('ninguna cubre → predeterminada y estado uncovered (AC-4)', () => {
    const d = chooseFulfillmentLocation(sedes, needs, avail([[10, 2, 1]]), { city: 'Cali' })
    expect(d).toEqual({ locationId: 1, routing: 'uncovered' })
  })

  it('catálogo sin inventario enlazado → todas cubren; empate a la predeterminada', () => {
    expect(covers([], new Map(), 2)).toBe(true)
    expect(chooseFulfillmentLocation(sedes, [], new Map(), {}).locationId).toBe(1)
  })

  it('sin sedes → null', () => {
    expect(chooseFulfillmentLocation([], needs, new Map(), {})).toEqual({ locationId: null, routing: 'default' })
  })
})
