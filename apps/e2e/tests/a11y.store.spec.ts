import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { SEEDED_PRODUCT } from '../lib/fixtures'

/**
 * HU-154 AC-1/AC-3/AC-4 · Accesibilidad del storefront como criterio de CI.
 *
 * - axe (WCAG 2.1 A/AA) en las páginas del flujo de compra: falla con cualquier
 *   violación "serious" o "critical" (contraste AA, nombres accesibles, etiquetas,
 *   ARIA inválido, idioma del documento…). Las "moderate/minor" se adjuntan al
 *   reporte sin bloquear.
 * - Teclado: el enlace "Saltar al contenido" es lo primero que recibe foco y
 *   lleva al <main>; el foco es visible.
 */
const PAGES: Array<{ name: string; path: string }> = [
  { name: 'home', path: '/' },
  { name: 'catálogo', path: '/shop' },
  { name: 'ficha de producto', path: `/shop/${SEEDED_PRODUCT.slug}` },
  { name: 'carrito', path: '/cart' },
  { name: 'checkout', path: '/checkout' },
  { name: 'consulta de pedido', path: '/pedido' },
]

async function audit(page: Page, name: string) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    // Widgets de terceros (pasarelas, analítica) fuera de nuestro control.
    .exclude('iframe')
    .analyze()
  const blocking = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  const summary = results.violations.map((v) => `${v.impact} · ${v.id} (${v.nodes.length}): ${v.help}\n    ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join('\n    ')}`)
  await test.info().attach(`axe-${name}.txt`, { body: summary.join('\n') || 'sin violaciones', contentType: 'text/plain' })
  expect(blocking.map((v) => `${v.id}: ${v.help} → ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`), `axe en ${name}`).toEqual([])
}

test.describe('Storefront · accesibilidad (axe WCAG 2.1 AA)', () => {
  for (const p of PAGES) {
    test(`${p.name} sin violaciones serias`, async ({ page }) => {
      const res = await page.goto(p.path)
      expect(res?.status() ?? 200).toBeLessThan(400)
      await page.waitForLoadState('networkidle').catch(() => undefined)
      await audit(page, p.name)
    })
  }

  test('teclado: "Saltar al contenido" es el primer foco y lleva al contenido', async ({ page }) => {
    await page.goto('/')
    await page.keyboard.press('Tab')
    const skip = page.locator('a[href="#contenido"]')
    await expect(skip).toBeFocused()
    await expect(skip).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(page.locator('#contenido')).toBeFocused()
  })

  test('teclado: el foco es visible en los controles', async ({ page }) => {
    await page.goto('/shop')
    for (let i = 0; i < 4; i++) await page.keyboard.press('Tab')
    const outline = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null
      if (!el || el === document.body) return 'none'
      const cs = getComputedStyle(el)
      return cs.outlineStyle !== 'none' && cs.outlineWidth !== '0px' ? 'ok' : cs.boxShadow !== 'none' ? 'ok' : 'none'
    })
    expect(outline).toBe('ok')
  })
})
