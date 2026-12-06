import { test, expect } from '@playwright/test'
import { adminApi } from '../lib/fixtures'
import { POS_URL, POS_PIN, setupPos, revokeDevice } from '../lib/pos'

/**
 * E25 · la app de cajas vende SIN conexión y sincroniza al volver la red
 * (ADR-015 §2.2, §2.4). Flujo real en el navegador: emparejar con el enlace del
 * panel → PIN → abrir caja → cortar la red → vender → reconectar → la cola queda
 * en cero y el pedido aparece en el panel.
 */
test.skip(!POS_URL, 'Sin E2E_POS_URL: la app de cajas no está levantada.')

test('vende sin conexión y sincroniza al reconectar', async ({ page, context }) => {
  const admin = await adminApi()
  const s = await setupPos(admin, 'UI')
  test.skip(!s, 'El plan de prueba no incluye punto de venta o no hay sedes.')

  // Emparejar con el enlace que da el panel.
  await page.goto(`/?pair=${encodeURIComponent(s!.code)}`)
  await page.getByRole('button', { name: 'Emparejar' }).click()

  // PIN del cajero.
  await page.getByRole('button', { name: s!.operatorName }).click()
  for (const d of POS_PIN) await page.getByRole('button', { name: d, exact: true }).click()
  await page.getByRole('button', { name: 'Entrar' }).click()

  // Abrir caja.
  await page.getByRole('button', { name: 'Abrir caja' }).first().click()
  await page.getByRole('button', { name: 'Abrir caja' }).last().click()
  await expect(page.getByText('Caja abierta').first()).toBeVisible()
  await page.getByRole('button', { name: 'Vender' }).click()

  // Sin conexión: vender el primer producto en efectivo exacto.
  await context.setOffline(true)
  const product = page.locator('.product').first()
  test.skip(!(await product.count()), 'El catálogo de prueba está vacío.')
  await product.click()
  const variant = page.getByRole('dialog').locator('td button:not([disabled])').first()
  if (await variant.count()) await variant.click()
  await page.getByRole('button', { name: 'Cobrar' }).click()
  await page.getByRole('button', { name: 'Agregar' }).click()
  await page.getByRole('button', { name: 'Registrar venta' }).click()
  await expect(page.getByRole('dialog', { name: 'Venta registrada' })).toBeVisible()
  const ticket = (await page.locator('pre.receipt').textContent())?.match(/Tiquete ([A-Z0-9]+-\d+)/)?.[1]
  expect(ticket, 'el recibo trae el número de tiquete').toBeTruthy()
  await page.getByRole('button', { name: 'Nueva venta' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Sin conexión' })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: 'pendiente' })).toBeVisible()

  // Reconectar: la cola baja a cero.
  await context.setOffline(false)
  await page.getByRole('button', { name: 'Ajustes' }).click()
  await page.getByRole('button', { name: 'Sincronizar ahora' }).click()
  await expect(page.getByText(/^0 evento\(s\) pendientes/)).toBeVisible({ timeout: 30_000 })

  // El panel ya ve la venta de esta caja.
  await expect.poll(async () => {
    const d = await (await admin.get('/api/admin/pos/dashboard?days=1')).json() as { byDevice: Array<{ name: string; tickets: number }> }
    return d.byDevice.find((x) => x.name === s!.deviceName)?.tickets ?? 0
  }, { timeout: 20_000 }).toBeGreaterThanOrEqual(1)

  await revokeDevice(admin, s!.deviceId)
  await admin.dispose()
})
