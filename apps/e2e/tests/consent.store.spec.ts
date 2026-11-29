import { test, expect } from '@playwright/test'

/**
 * HU-152 · Consentimiento de cookies: banner en la primera visita, opt-in para
 * la analítica, decisión recordada y revocable desde el pie de página.
 */
test.describe('Storefront · consentimiento de cookies', () => {
  test('primera visita: banner; "Solo esenciales" guarda la decisión sin analítica', async ({ page, context }) => {
    await context.clearCookies()
    await page.goto('/')
    const banner = page.getByRole('region', { name: /cookies/i })
    await expect(banner).toBeVisible()
    await banner.getByRole('button', { name: /solo esenciales|essential only/i }).click()
    await expect(banner).toBeHidden()
    const c = (await context.cookies()).find((x) => x.name === 'mk_consent')
    expect(c, 'cookie de consentimiento').toBeTruthy()
    expect(decodeURIComponent(c!.value)).toContain('"analytics":false')
    await page.reload()
    await expect(page.getByRole('region', { name: /cookies/i })).toBeHidden()
  })

  test('la decisión es revocable desde "Preferencias de cookies"', async ({ page, context }) => {
    await context.clearCookies()
    await page.goto('/')
    await page.getByRole('region', { name: /cookies/i }).getByRole('button', { name: /aceptar todo|accept all/i }).click()
    await page.getByRole('button', { name: /preferencias de cookies|cookie preferences/i }).first().click()
    const prefs = page.getByRole('region', { name: /cookies/i })
    await expect(prefs.getByRole('switch', { name: /anal/i })).toBeChecked()
    await prefs.getByRole('switch', { name: /anal/i }).uncheck()
    await prefs.getByRole('button', { name: /guardar|save/i }).click()
    const c = (await context.cookies()).find((x) => x.name === 'mk_consent')
    expect(decodeURIComponent(c!.value)).toContain('"analytics":false')
  })
})
