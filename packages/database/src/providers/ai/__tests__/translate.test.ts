import { protectMarkup, restoreMarkup, translateTask, validateTranslation, TRANSLATE_MAX_CHARS } from '../translate'

describe('HU-118 · protección de marcado', () => {
  it('sustituye etiquetas y URL y las restaura', () => {
    const src = '<p>Hola <a href="https://x.co/a">mundo</a></p> ver https://ejemplo.com/p?q=1'
    const p = protectMarkup(src)
    expect(p.text).not.toMatch(/<|https?:/)
    expect(p.tokens).toHaveLength(5) // la URL dentro de la etiqueta viaja con ella
    expect(restoreMarkup(p.text, p.tokens)).toBe(src)
  })
  it('rechaza marcadores perdidos, repetidos o inventados', () => {
    const p = protectMarkup('<b>a</b>')
    expect(restoreMarkup('⟦0⟧a', p.tokens)).toBeNull()
    expect(restoreMarkup('⟦0⟧⟦0⟧a⟦1⟧', p.tokens)).toBeNull()
    expect(restoreMarkup('⟦0⟧a⟦1⟧⟦7⟧', p.tokens)).toBeNull()
    expect(restoreMarkup('⟦0⟧hello⟦1⟧', p.tokens)).toBe('<b>hello</b>')
  })
})

describe('HU-118 · translateTask', () => {
  it('omite slug y vacíos; null si no hay texto o excede el tope', () => {
    expect(translateTask({ fields: { slug: 'x', name: ' ' }, sourceLocale: 'es-CO', targetLocale: 'en-US' })).toBeNull()
    expect(translateTask({ fields: { description: 'a'.repeat(TRANSLATE_MAX_CHARS + 1) }, sourceLocale: 'es-CO', targetLocale: 'en-US' })).toBeNull()
    const t = translateTask({ fields: { name: 'Taza', slug: 'taza', description: '<p>Linda</p>' }, sourceLocale: 'es-CO', targetLocale: 'en-US' })!
    expect(t.task).toBe('translate')
    expect(Object.keys(t.output!.spec)).toEqual(['name', 'description'])
    expect(t.data.map((d) => d.text)).toEqual(['Taza', '⟦0⟧Linda⟦1⟧'])
    expect(t.instructions).toContain('en-US')
  })
  it('valida la salida y restaura el marcado; nunca acepta HTML del modelo', () => {
    const t = translateTask({ fields: { name: 'Taza', description: '<p>Linda</p>' }, sourceLocale: 'es-CO', targetLocale: 'en-US' })!
    const ok = t.validate!({ name: 'Mug', description: '⟦0⟧Pretty<img src=x onerror=1>⟦1⟧' })
    expect(ok).toEqual({ ok: true, value: { name: 'Mug', description: '<p>Pretty</p>' }, dropped: [] })
    expect(t.validate!({ name: 'Mug', description: 'Pretty' }).ok).toBe(false)
    expect(validateTranslation(t.output!.spec, t.tokens, { name: 'Mug' }).ok).toBe(false)
  })
})
