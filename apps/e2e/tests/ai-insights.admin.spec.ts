import { test, expect } from '@playwright/test'

/**
 * E16 · Panel (proyecto `admin`): patrones de compra (HU-142), segmentos por
 * afinidad (HU-141), filtro de riesgo en pedidos (HU-145) y la IA apagada de
 * forma segura cuando el ambiente no tiene llave (ADR-014). No requiere
 * proveedores reales de IA.
 */
test.describe('E16 · panel', () => {
  test('Patrones de compra: carga, cambia el período y exporta CSV', async ({ page }) => {
    await page.goto('/reportes/patrones')
    await expect(page.getByRole('heading', { name: /Patrones de compra|Purchase patterns/ })).toBeVisible()
    await expect(page.getByText(/Pedidos pagados|Paid orders/)).toBeVisible()
    await page.getByLabel(/Período|Period/).selectOption('30')
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name: /Exportar CSV|Export CSV/ }).click(),
    ])
    expect(download.suggestedFilename()).toMatch(/patrones-30d\.csv/)
  })

  test('Segmentos por afinidad: muestra grupos o el aviso de datos insuficientes', async ({ page }) => {
    await page.goto('/clientes/afinidad')
    await expect(page.getByRole('heading', { name: /Segmentos por afinidad|Affinity segments/ })).toBeVisible()
    await expect(page.getByText(/clientes analizados|customers analyzed|suficientes clientes|enough customers/)).toBeVisible()
  })

  test('el API de afinidad nunca expone ids de clientes', async ({ request }) => {
    const res = await request.get('/api/admin/segments/affinity')
    expect(res.ok()).toBeTruthy()
    const body = await res.json()
    for (const c of body.clusters ?? []) expect(c.customerIds).toBeUndefined()
  })

  test('Pedidos: filtro «Por revisar (riesgo)» se activa y desactiva', async ({ page }) => {
    await page.goto('/pedidos')
    await page.getByRole('link', { name: /Por revisar \(riesgo\)|To review \(risk\)/ }).click()
    await expect(page).toHaveURL(/riesgo=1/)
    await page.getByRole('link', { name: /Por revisar \(riesgo\)|To review \(risk\)/ }).click()
    await expect(page).not.toHaveURL(/riesgo=1/)
  })

  test('sin llave de IA las funciones responden «no disponible» sin romper', async ({ request }) => {
    const res = await request.post('/api/admin/ai/product-copy', { data: { name: 'Producto E2E' } })
    test.skip(res.status() === 200, 'El ambiente tiene IA configurada')
    expect([503, 403]).toContain(res.status())
    expect((await res.json()).reason).toMatch(/disabled|plan|store_disabled/)
    const status = await (await request.get('/api/admin/ai/status')).json()
    expect(typeof status.available).toBe('boolean')
  })
})
