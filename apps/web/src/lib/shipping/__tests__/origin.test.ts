import { mergeShipOrigin } from '../origin'

const config = {
  origin_name: 'Mi Tienda', origin_street: 'Calle 1 # 2-3', origin_neighborhood: 'Centro', origin_city: 'Bogotá',
  origin_department: 'Cundinamarca', origin_postal_code: '110111', origin_phone: '3000000000', origin_email: 'envios@example.com',
}

describe('HU-179 AC-3 · origen del envío', () => {
  it('sin sede → config de envíos', () => {
    expect(mergeShipOrigin(config, null)).toBe(config)
  })
  it('sede con dirección completa → su dirección; lo faltante desde la config', () => {
    const o = mergeShipOrigin(config, { locationId: 2, name: 'Sede Medellín', street: 'Cra 50 # 10-20', city: 'Medellín', department: 'Antioquia', postalCode: null, phone: '6040000000' })
    expect(o).toEqual({ ...config, origin_street: 'Cra 50 # 10-20', origin_neighborhood: '', origin_city: 'Medellín', origin_department: 'Antioquia', origin_phone: '6040000000' })
  })
  it('sede sin dirección completa → config (no mezcla ciudades)', () => {
    expect(mergeShipOrigin(config, { locationId: 2, name: 'X', street: null, city: 'Medellín', department: 'Antioquia', postalCode: null, phone: null })).toBe(config)
  })
})
