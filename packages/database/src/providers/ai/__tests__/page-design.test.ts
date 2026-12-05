/**
 * HU-224a · página en borrador por IA: contrato anidado, lista cerrada de
 * bloques, conversión a paquete de página (HU-255) sin imágenes ni enlaces.
 */
import { validateOutput, specToJsonSchema } from '../output'
import { PAGE_DRAFT_SPEC, pageDraftTask, aiPageToPackage, slugFromLabel, type PageDraftRaw } from '../page-design'
import { parsePagePackage } from '../../../queries/page-package'

const raw = {
  page_label: 'Nuestra historia',
  meta_title: 'Nuestra historia',
  sections: [
    { type: 'content_section', title: 'Quiénes somos', body: 'Somos un taller familiar.', cta_label: 'Ver tienda', image_url: 'https://evil/x.png' },
    { type: 'cards', title: 'Por qué elegirnos', items: [{ title: 'Hecho a mano', description: 'Cada pieza es única.', icon: 'star' }, { title: 'Envíos', description: 'A todo el país.' }] },
    { type: 'faq', title: 'Preguntas', items: [{ question: '¿Hacen envíos?', answer: 'Sí.' }] },
    { type: 'featured_products', title: 'Lo más nuevo' },
    { type: 'blog_preview', title: 'Notas' },
  ],
}

it('el contrato anidado valida, descarta claves extra y rechaza tipos fuera de la lista', () => {
  const ok = validateOutput<PageDraftRaw>(PAGE_DRAFT_SPEC, raw)
  expect(ok).toMatchObject({ ok: true })
  if (!('value' in ok)) throw new Error()
  expect(ok.dropped).toEqual(expect.arrayContaining(['sections[0].image_url', 'sections[1].items[0].icon']))
  expect(validateOutput(PAGE_DRAFT_SPEC, { ...raw, sections: [{ type: 'testimonials', title: 'x' }] })).toMatchObject({ ok: false })
  expect(validateOutput(PAGE_DRAFT_SPEC, { ...raw, sections: [{ type: 'text', title: '<script>x</script>Hola' }] })).toMatchObject({ ok: true, value: { sections: [{ title: 'Hola' }] } })
  const schema = specToJsonSchema(PAGE_DRAFT_SPEC) as unknown as { properties: { sections: { type: string; items: { properties: { items: { type: string } } } } } }
  expect(schema.properties.sections.type).toBe('array')
  expect(schema.properties.sections.items.properties.items.type).toBe('array')
})

it('convierte a paquete de página válido: columnas, settings, ítems por tipo; sin imágenes', () => {
  const v = validateOutput<PageDraftRaw>(PAGE_DRAFT_SPEC, raw)
  if (!('value' in v)) throw new Error()
  const pkg = aiPageToPackage(v.value, { hasProducts: true, hasBlog: false })
  const parsed = parsePagePackage(pkg)
  expect(parsed.sections.map((s) => s.section_type)).toEqual(['content_section', 'cards', 'faq', 'featured_products'])
  const cs = parsed.sections[0]
  expect(cs).toMatchObject({ title: 'Quiénes somos', body: 'Somos un taller familiar.', cta_label: 'Ver tienda', settings: { layout: 'text-only' }, enabled: true, order_index: 0 })
  expect(cs.image_url).toBeUndefined()
  expect(parsed.sections[1].items).toEqual([
    expect.objectContaining({ item_type: 'card', title: 'Hecho a mano', description: 'Cada pieza es única.' }),
    expect.objectContaining({ item_type: 'card', title: 'Envíos' }),
  ])
  expect(parsed.sections[1].items[0].icon).toBeUndefined()
  expect(parsed.sections[2].items[0]).toMatchObject({ item_type: 'faq', question: '¿Hacen envíos?', answer: 'Sí.' })
  expect(pkg.page).toMatchObject({ label: 'Nuestra historia', page_type: 'content' })
})

it('sin productos no ofrece ni conserva bloques de catálogo', () => {
  const t = pageDraftTask({ brief: 'Página de contacto', locale: 'es-CO', hasProducts: false, hasBlog: false })
  expect(t.task).toBe('site_design')
  expect(t.instructions).not.toMatch(/featured_products|blog_preview/)
  expect(t.instructions).toMatch(/opiniones/)
  const pkg = aiPageToPackage(raw as PageDraftRaw, { hasProducts: false, hasBlog: false })
  expect(pkg.sections.map((s) => s.section_type)).toEqual(['content_section', 'cards', 'faq'])
})

it('slug a partir del nombre', () => {
  expect(slugFromLabel('Nuestra Historia ✨ 2026')).toBe('nuestra-historia-2026')
  expect(slugFromLabel('!!!')).toBe('pagina')
})

describe('HU-224c · plan de sitio', () => {
  const { SITE_PLAN_SPEC, sitePlanTask, filterSitePlan } = jest.requireActual('../page-design')
  it('contrato: máximo 5 páginas con encargo', () => {
    const pages = Array.from({ length: 6 }, (_, i) => ({ label: `P${i}`, purpose: 'Contar algo importante de la tienda' }))
    expect(validateOutput(SITE_PLAN_SPEC, { pages })).toMatchObject({ ok: false })
    expect(validateOutput(SITE_PLAN_SPEC, { pages: pages.slice(0, 3) })).toMatchObject({ ok: true })
    expect(validateOutput(SITE_PLAN_SPEC, { pages: [{ label: 'X', purpose: 'corto' }] })).toMatchObject({ ok: false })
  })
  it('quita páginas existentes y duplicadas', () => {
    const plan = { pages: [
      { label: 'Nosotros', purpose: 'x'.repeat(20) }, { label: 'Envíos', purpose: 'x'.repeat(20) },
      { label: 'envios', purpose: 'x'.repeat(20) }, { label: 'Contacto', purpose: 'x'.repeat(20) },
    ] }
    const f = filterSitePlan(plan, [{ label: 'Nosotros', slug: 'nosotros' }, { label: 'Hablemos', slug: 'contacto' }])
    expect(f.pages.map((p: { label: string }) => p.label)).toEqual(['Envíos'])
  })
  it('las páginas existentes van como datos', () => {
    const t = sitePlanTask({ brief: 'Tienda de cerámica artesanal', existingPages: ['Inicio', 'Nosotros'], locale: 'es-CO' })
    expect(t.data[1]).toMatchObject({ label: 'paginas_existentes', text: 'Inicio, Nosotros' })
  })
})
