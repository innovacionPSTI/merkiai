import { diffSnapshots, describeDiff, hasChanges, type PageSnapshot } from '../content-revisions'

const base: PageSnapshot = {
  page: { key: 'home', label: 'Inicio', updated_at: '2026-01-01' },
  sections: [
    { id: 1, page_key: 'home', section_type: 'hero', title: 'Hola', order_index: 0 },
    { id: 2, page_key: 'home', section_type: 'cards', title: 'Tarjetas', order_index: 1 },
  ],
  items: [{ id: 10, section_id: 2, title: 'A', order_index: 0 }],
}

describe('HU-127 · diferencias entre revisiones', () => {
  it('sin cambios (ignora updated_at)', () => {
    const d = diffSnapshots(base, { ...base, page: { ...base.page, updated_at: '2026-02-02' } })
    expect(hasChanges(d)).toBe(false)
    expect(describeDiff(d)).toBe('sin cambios')
  })

  it('detecta secciones e ítems nuevos, editados, eliminados y reordenados', () => {
    const next: PageSnapshot = {
      page: { ...base.page, label: 'Home' },
      sections: [
        { ...base.sections[1], order_index: 0, title: 'Nuevas tarjetas' },
        { id: 3, page_key: 'home', section_type: 'faq', title: 'FAQ', order_index: 1 },
      ],
      items: [{ id: 11, section_id: 2, title: 'B', order_index: 0 }],
    }
    const d = diffSnapshots(base, next)
    expect(d).toMatchObject({ pageChanged: true, sectionsAdded: 1, sectionsRemoved: 1, sectionsChanged: 1, itemsAdded: 1, itemsRemoved: 1, reordered: true })
    expect(describeDiff(d)).toBe('datos de la página, 1 sección nueva, 1 sección editada, 1 sección eliminada, 1 ítem nuevo, 1 ítem eliminado, orden cambiado')
  })

  it('primera revisión: todo es nuevo', () => {
    const d = diffSnapshots(null, base)
    expect(d.sectionsAdded).toBe(2)
    expect(d.itemsAdded).toBe(1)
  })
})
