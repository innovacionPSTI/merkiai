/**
 * @jest-environment jsdom
 */
/**
 * HU-079 — AdminSidebar responsive.
 * Cubre: navegación filtrada por rol, drawer hamburguesa (móvil) y expansión de grupos.
 */
import { render, screen, fireEvent } from '@testing-library/react'
import '@testing-library/jest-dom'
import AdminSidebar from '../AdminSidebar'

const mockPush = jest.fn()
jest.mock('next/navigation', () => ({ usePathname: () => '/dashboard', useRouter: () => ({ push: mockPush }) }))
jest.mock('@stackframe/stack', () => ({ useStackApp: () => ({ signOut: jest.fn() }) }))
// HU-466 · el selector de idioma usa una server action (no aplica en jsdom).
jest.mock('../PanelLocaleSelect', () => function PanelLocaleSelect() { return null })

describe('AdminSidebar', () => {
  it('muestra la navegación y el logout para super_admin', () => {
    render(<AdminSidebar role="super_admin" />)
    expect(screen.getByText('Dashboard')).toBeInTheDocument()
    expect(screen.getByText('Catálogo')).toBeInTheDocument()
    expect(screen.getByText('Configuración')).toBeInTheDocument()
    expect(screen.getByText('Cerrar sesión')).toBeInTheDocument()
  })

  it('el menú hamburguesa abre/cierra el drawer (responsive)', () => {
    render(<AdminSidebar role="super_admin" />)
    const aside = screen.getByRole('complementary')
    // Cerrado en móvil: fuera de pantalla
    expect(aside.className).toContain('-translate-x-full')
    fireEvent.click(screen.getByLabelText('Abrir menú'))
    // Abierto: entra en pantalla
    expect(aside.className).not.toContain('-translate-x-full')
  })

  it('E25 · «Punto de venta» va en el primer nivel con la feature pos y se oculta sin ella', () => {
    const { unmount } = render(<AdminSidebar role="super_admin" pos />)
    expect(screen.getByRole('link', { name: /Punto de venta/ })).toHaveAttribute('href', '/pos')
    unmount()
    render(<AdminSidebar role="super_admin" pos={false} />)
    fireEvent.click(screen.getByRole('button', { name: /Ventas/ }))
    expect(screen.queryByText('Punto de venta')).not.toBeInTheDocument()
  })

  it('expande un grupo al hacer clic y muestra sus hijos', () => {
    render(<AdminSidebar role="super_admin" />)
    expect(screen.queryByText('Productos')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Catálogo/ }))
    expect(screen.getByText('Productos')).toBeInTheDocument()
    expect(screen.getByText('Categorías')).toBeInTheDocument()
  })

  it('Configuración (leaf-group) se expande y se COLAPSA con el chevron', () => {
    render(<AdminSidebar role="super_admin" />)
    // Colapsado: no se ve "General"
    expect(screen.queryByText('General')).not.toBeInTheDocument()
    // Expandir con el botón del chevron (no el link de navegación)
    fireEvent.click(screen.getByRole('button', { name: /Expandir Configuración/ }))
    expect(screen.getByText('General')).toBeInTheDocument()
    // Colapsar de nuevo (antes quedaba fijo por la ruta)
    fireEvent.click(screen.getByRole('button', { name: /Colapsar Configuración/ }))
    expect(screen.queryByText('General')).not.toBeInTheDocument()
  })

  it('HU-350/HU-368 · sin pageBuilder: "Páginas" (fallback) y sin "Constructor"', () => {
    render(<AdminSidebar role="super_admin" pageBuilder={false} />)
    fireEvent.click(screen.getByRole('button', { name: /Sitio web/ }))
    expect(screen.getByText('Páginas')).toBeInTheDocument()
    expect(screen.queryByText('Constructor')).not.toBeInTheDocument()
  })

  it('HU-350/HU-368 · con pageBuilder: "Constructor" y SIN "Páginas" (retirada)', () => {
    render(<AdminSidebar role="super_admin" pageBuilder={true} />)
    fireEvent.click(screen.getByRole('button', { name: /Sitio web/ }))
    expect(screen.getByText('Constructor')).toBeInTheDocument()
    expect(screen.queryByText('Páginas')).not.toBeInTheDocument()
  })

  it('menú por intención: Segmentos en Clientes; WhatsApp y SMS se oculta si el plan lo apaga', () => {
    const { unmount } = render(<AdminSidebar role="super_admin" />)
    fireEvent.click(screen.getByRole('button', { name: /^Clientes/ }))
    expect(screen.getByText('Segmentos')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Configuración/ }))
    expect(screen.getByText('WhatsApp y SMS')).toBeInTheDocument()
    unmount()
    render(<AdminSidebar role="super_admin" messaging={false} />)
    fireEvent.click(screen.getByRole('button', { name: /Configuración/ }))
    expect(screen.queryByText('WhatsApp y SMS')).not.toBeInTheDocument()
  })

  it('HU-530 · Ctrl+K abre el buscador; filtra el menú visible y navega con Enter', () => {
    render(<AdminSidebar role="super_admin" messaging={false} />)
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    const input = screen.getByRole('combobox')
    fireEvent.change(input, { target: { value: 'cupon' } })
    expect(screen.getByRole('option', { name: /Cupones/ })).toBeInTheDocument()
    fireEvent.change(input, { target: { value: 'whatsapp' } })
    expect(screen.queryByRole('option', { name: /WhatsApp/ })).not.toBeInTheDocument()
    fireEvent.change(input, { target: { value: 'segmen' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(mockPush).toHaveBeenCalledWith('/segmentos')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('E24 · sin inventory: no aparece el grupo "Inventario"', () => {
    render(<AdminSidebar role="super_admin" inventory={false} />)
    expect(screen.queryByText('Inventario')).not.toBeInTheDocument()
  })

  it('E24 · con inventory: aparece "Inventario" → "Existencias"', () => {
    render(<AdminSidebar role="super_admin" inventory={true} />)
    fireEvent.click(screen.getByRole('button', { name: /Inventario/ }))
    expect(screen.getByText('Existencias')).toBeInTheDocument()
  })

  it('oculta secciones sin permiso según el rol (vendedor no ve Configuración)', () => {
    render(<AdminSidebar role="vendedor" />)
    expect(screen.getByText('Dashboard')).toBeInTheDocument()
    expect(screen.getByText('Catálogo')).toBeInTheDocument()
    expect(screen.queryByText('Configuración')).not.toBeInTheDocument()
    expect(screen.queryByText('Sistema')).not.toBeInTheDocument()
  })
})

describe('AdminSidebar · HU-466 idioma del panel', () => {
  it('en inglés traduce grupos, enlaces, rol y cierre de sesión', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { I18nProvider } = require('@merkiai/ui')
    render(<I18nProvider locale="en-US"><AdminSidebar role="super_admin" /></I18nProvider>)
    expect(screen.getByText('Catalog')).toBeInTheDocument()
    expect(screen.getByText('Settings')).toBeInTheDocument()
    expect(screen.getByText('Sign out')).toBeInTheDocument()
    expect(screen.getByText('Super admin')).toBeInTheDocument()
  })
})
