import { render, screen } from '@testing-library/react'
import { EmptyList, buttonClass } from '@merkiai/ui'

describe('HU-532 · estado vacío y botones uniformes', () => {
  it('vacío: título, descripción y acción', () => {
    render(<EmptyList icon="product" title="Aún no tienes productos" description="Crea tu catálogo" action={<a href="/productos/nuevo">Nuevo producto</a>} />)
    expect(screen.getByRole('status')).toHaveTextContent('Aún no tienes productos')
    expect(screen.getByRole('link', { name: 'Nuevo producto' })).toBeInTheDocument()
  })
  it('con filtros no invita a crear', () => {
    render(<EmptyList variant="filtered" title="Sin resultados" action={<a href="/x">Crear</a>} />)
    expect(screen.queryByRole('link', { name: 'Crear' })).not.toBeInTheDocument()
  })
  it('buttonClass da las mismas clases a enlaces y botones', () => {
    expect(buttonClass('primary', 'sm')).toContain('bg-brand-primary')
    expect(buttonClass('danger')).toContain('bg-red-600')
    expect(buttonClass('secondary', 'sm', 'w-full')).toContain('w-full')
  })
})
