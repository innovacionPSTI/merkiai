/**
 * HU-224b · apariencia con IA: tokens validados y contraste corregido.
 */
import { validateOutput } from '../output'
import { THEME_PROPOSAL_SPEC, normalizeThemeProposal, contrast, ensureContrast, themeProposalTask } from '../appearance'

const good = {
  name: 'Bosque sereno', rationale: 'Verdes suaves y tipografía limpia.',
  color_primary: '#2F6B4F', color_dark: '#1F4A36', color_cream: '#F4F8F3', color_cream_warm: '#EAF2E8',
  color_yellow: '#DDEFC9', color_yellow_pale: '#F1F8E8', color_text: '#1B2620', color_price: '#2F6B4F',
  font_display: 'lora', font_body: 'inter',
}

it('contrato: fuentes de lista cerrada; colores de 7 caracteres', () => {
  expect(validateOutput(THEME_PROPOSAL_SPEC, good)).toMatchObject({ ok: true })
  expect(validateOutput(THEME_PROPOSAL_SPEC, { ...good, font_body: 'comic-sans' })).toMatchObject({ ok: false })
  expect(validateOutput(THEME_PROPOSAL_SPEC, { ...good, color_text: 'black' })).toMatchObject({ ok: false })
})

it('normaliza: rechaza colores no hex y corrige contraste de texto/marca/precio', () => {
  expect(normalizeThemeProposal({ ...good, color_primary: 'url(x)' })).toBeNull()
  const ok = normalizeThemeProposal(good)!
  expect(ok.adjusted).toEqual([])
  const low = normalizeThemeProposal({ ...good, color_text: '#9fb0a6', color_primary: '#a8d5ba', color_price: '#cccccc' })!
  expect(low.adjusted).toEqual(expect.arrayContaining(['color_text', 'color_primary', 'color_price']))
  expect(contrast(low.colors.color_text, low.colors.color_cream)).toBeGreaterThanOrEqual(4.5)
  expect(contrast(low.colors.color_primary, low.colors.color_cream)).toBeGreaterThanOrEqual(4.5)
})

it('fondo oscuro se reemplaza por uno claro; ensureContrast nunca empeora', () => {
  const dark = normalizeThemeProposal({ ...good, color_cream: '#111111' })!
  expect(dark.adjusted).toContain('color_cream')
  expect(ensureContrast('#000000', '#ffffff', 4.5)).toBe('#000000')
})

it('la descripción va como dato no confiable', () => {
  const t = themeProposalTask({ brief: 'más minimalista y verde', locale: 'es-CO' })
  expect(t.data[0]).toMatchObject({ label: 'descripcion' })
  expect(t.task).toBe('site_design')
})
