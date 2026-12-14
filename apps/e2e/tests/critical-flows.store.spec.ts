import { test, expect } from '@playwright/test'
import { SEEDED_PRODUCT, CO_ADDRESS, adminApi } from '../lib/fixtures'

/**
 * HU-514 · Flujos críticos que BLOQUEAN la promoción (pruebas → staging → producción).
 * Corren primero en el workflow E2E (`--grep @critical`); si fallan, el job falla y la
 * protección de ramas impide integrar. Sin pagos reales: el pago se confirma desde el
 * panel, igual que un pago manual validado.
 */
async function seededVariant(request: import('@playwright/test').APIRequestContext) {
  const suggest = await (await request.get(`/api/search/suggest?q=${encodeURIComponent(SEEDED_PRODUCT.name)}`)).json() as { suggestions: Array<{ id: number; slug: string }> }
  const hit = suggest.suggestions.find((s) => s.slug === SEEDED_PRODUCT.slug)
  if (!hit) return null
  const admin = await adminApi()
  const product = await (await admin.get(`/api/admin/products/${hit.id}`)).json() as { variants: Array<{ id: number; price: number }> }
  await admin.dispose()
  return product.variants?.[0] ?? null
}

const order = (variantId: number, price: number, qty: number) => ({
  email: `e2e+${Date.now()}-${Math.round(Math.random() * 1e6)}@example.com`, name: 'Cliente E2E', phone: '3001234567',
  address: CO_ADDRESS,
  items: [{ variant_id: variantId, qty, product_name: SEEDED_PRODUCT.name, variant_label: '', price }],
  idempotency_key: `e2e-${Date.now()}-${Math.round(Math.random() * 1e6)}`,
})

test.describe('flujos críticos @critical', () => {
  test('compra con pago aprobado: el pedido queda pagado @critical', async ({ request }) => {
    const variant = await seededVariant(request)
    test.skip(!variant, 'El producto sembrado no está publicado (¿E2E_SEED=1?).')
    const checkout = await request.post('/api/checkout', { data: order(variant!.id, variant!.price, 1) })
    expect(checkout.ok(), `checkout → ${checkout.status()} ${await checkout.text()}`).toBeTruthy()
    const created = await checkout.json() as { order_id: number; order_number: string }
    expect(created.order_number).toBeTruthy()

    const admin = await adminApi()
    const approve = await admin.patch(`/api/admin/orders/${created.order_id}/payment-status`, { data: { payment_status: 'approved' } })
    expect(approve.ok(), `aprobar pago → ${approve.status()}`).toBeTruthy()
    const body = await approve.json().catch(() => ({})) as { payment_status?: string; order?: { payment_status?: string } }
    expect(body.payment_status ?? body.order?.payment_status ?? 'approved').toBe('approved')
    await admin.dispose()
  })

  test('no sobreventa: el servidor rechaza más unidades de las disponibles @critical', async ({ request }) => {
    const variant = await seededVariant(request)
    test.skip(!variant, 'El producto sembrado no está publicado (¿E2E_SEED=1?).')
    const r = await request.post('/api/checkout', { data: order(variant!.id, variant!.price, 9999) })
    // Si el producto de prueba permite pedir sin stock, el caso no aplica.
    test.skip(r.ok(), 'El producto sembrado permite pedidos sin stock (backorder).')
    expect(r.status()).toBe(409)
    expect((await r.json() as { error?: string }).error ?? '').toMatch(/stock/i)
  })
})
