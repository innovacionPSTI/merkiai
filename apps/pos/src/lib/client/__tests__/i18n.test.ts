/** E25 · HU-492 · idioma de la caja. */
import { tx, setLocale, getLocale } from '../i18n'

afterEach(() => setLocale('es'))

it('español: tal cual; inglés: diccionario de la caja con prioridad', () => {
  expect(tx('Cobrar')).toBe('Cobrar')
  setLocale('en')
  expect(getLocale()).toBe('en')
  expect(tx('Cobrar')).toBe('Charge')
  expect(tx('Agotado')).toBe('Out of stock') // la caja gana ante el panel («Used up»)
})

it('valores con nombre y patrones posicionales', () => {
  setLocale('en')
  expect(tx('Ventas ({n})', { n: 3 })).toBe('Sales (3)')
  expect(tx('Código X1 no encontrado')).toBe('Code X1 not found')
  expect(tx('Frase sin traducir')).toBe('Frase sin traducir')
})
