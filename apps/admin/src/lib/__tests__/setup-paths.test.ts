import { buildSetupPaths, overallPercent, type SetupInput } from '../setup-paths'

const base: SetupInput = { products: 0, payment: false, shipping: false, taxes: false, email: false, messaging: false, marketing: false, logo: false, domain: false, legal: false, pageBuilder: false }

describe('HU-531 · Configura tu tienda por intención', () => {
  it('tres caminos con el avance real', () => {
    const p = buildSetupPaths({ ...base, products: 3, payment: true, email: true, logo: true })
    expect(p.map((x) => x.key)).toEqual(['vender', 'comunicar', 'presencia'])
    expect(p[0]).toMatchObject({ done: 2, percent: 50 })
    expect(p[1]).toMatchObject({ done: 1, percent: 33 })
    expect(overallPercent(p)).toBe(40) // 4 de 10
  })
  it('las funciones fuera del plan no aparecen', () => {
    const p = buildSetupPaths({ ...base, messaging: null, marketing: null, domain: null })
    expect(p[1].steps.map((s) => s.key)).toEqual(['correo'])
    expect(p[2].steps.map((s) => s.key)).toEqual(['logo', 'legal'])
  })
  it('lo legal va al Constructor cuando está disponible', () => {
    expect(buildSetupPaths({ ...base, pageBuilder: true })[2].steps.find((s) => s.key === 'legal')?.href).toBe('/constructor')
    expect(buildSetupPaths(base)[2].steps.find((s) => s.key === 'legal')?.href).toBe('/configuracion/legal')
  })
})
