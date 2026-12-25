import { matchCommands, normalizeSearch, isPaletteShortcut, type CommandEntry } from '../command-search'

const E: CommandEntry[] = [
  { id: '1', href: '/pedidos', label: 'Pedidos', group: 'Ventas', kind: 'nav' },
  { id: '2', href: '/cupones', label: 'Cupones', group: 'Marketing', kind: 'nav' },
  { id: '3', href: '/configuracion/envios', label: 'Envíos', group: 'Configuración', kind: 'nav' },
  { id: '4', href: '/reportes/patrones', label: 'Patrones de compra', group: 'Ventas', kind: 'nav' },
  { id: 'a', href: '/productos/nuevo', label: 'Nuevo producto', group: 'Acción', kind: 'action' },
]

describe('HU-530 · coincidencia de comandos', () => {
  it('ignora tildes y mayúsculas', () => {
    expect(normalizeSearch(' ENVÍOS ')).toBe('envios')
    expect(matchCommands(E, 'envios').map((e) => e.href)).toEqual(['/configuracion/envios'])
  })
  it('prioriza el inicio del nombre, luego palabra, luego grupo', () => {
    expect(matchCommands(E, 'compra').map((e) => e.id)).toEqual(['4'])
    expect(matchCommands(E, 'ventas').map((e) => e.id)).toEqual(['1', '4'])
    expect(matchCommands(E, 'p').map((e) => e.id).slice(0, 2)).toEqual(['1', '4'])
  })
  it('sin término muestra las acciones rápidas', () => {
    expect(matchCommands(E, '').map((e) => e.id)).toEqual(['a'])
  })
  it('atajo Ctrl/Cmd+K', () => {
    expect(isPaletteShortcut({ key: 'k', ctrlKey: true, metaKey: false })).toBe(true)
    expect(isPaletteShortcut({ key: 'K', ctrlKey: false, metaKey: true })).toBe(true)
    expect(isPaletteShortcut({ key: 'k', ctrlKey: false, metaKey: false })).toBe(false)
  })
})
