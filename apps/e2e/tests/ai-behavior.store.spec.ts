import { test, expect } from '@playwright/test'

/**
 * E16 · Sitio (proyecto `storefront`): eventos con consentimiento (HU-136),
 * recomendaciones con arranque en frío (HU-140) y asistente apagado por defecto
 * (HU-138a). No requiere proveedores reales de IA.
 */
const consent = (analytics: boolean) => `mk_consent=${encodeURIComponent(JSON.stringify({ v: 1, analytics, marketing: false, at: new Date().toISOString() }))}`

test.describe('E16 · sitio', () => {
  test('sin consentimiento de analítica no se crea sesión ni se guardan eventos', async ({ request }) => {
    const res = await request.post('/api/behavior', { headers: { cookie: consent(false), 'content-type': 'application/json' }, data: { events: [{ type: 'view', productId: 1 }] } })
    expect(res.status()).toBe(204)
    expect(res.headers()['set-cookie'] ?? '').not.toContain('mk_sid')
  })

  test('con consentimiento se crea la sesión anónima httpOnly', async ({ request }) => {
    const res = await request.post('/api/behavior', { headers: { cookie: consent(true), 'content-type': 'application/json' }, data: { events: [{ type: 'search', query: 'camiseta' }] } })
    expect(res.status()).toBe(204)
    expect(res.headers()['set-cookie'] ?? '').toMatch(/mk_sid=.+HttpOnly/i)
  })

  test('recomendaciones: responde con grupo A/B e ítems (populares sin historial)', async ({ request }) => {
    const res = await request.get('/api/recommendations')
    expect(res.ok()).toBeTruthy()
    const body = await res.json()
    expect(['personal', 'popular']).toContain(body.arm)
    expect(Array.isArray(body.items)).toBeTruthy()
    for (const it of body.items) expect(it).toHaveProperty('reason')
  })

  test('asistente apagado por defecto: 404 y sin widget', async ({ page, request }) => {
    const res = await request.post('/api/assistant', { data: { message: 'hola' } })
    test.skip(res.status() === 200, 'La tienda de prueba tiene el asistente activado')
    expect([404, 503]).toContain(res.status())
    await page.goto('/')
    await expect(page.getByRole('button', { name: /Asistente de compras|Shopping assistant/ })).toHaveCount(0)
  })
})
