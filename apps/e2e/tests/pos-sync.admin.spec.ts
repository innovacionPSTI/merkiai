import { test, expect } from '@playwright/test'
import { randomUUID } from 'crypto'
import { adminApi } from '../lib/fixtures'
import { POS_URL, setupPos, pairDevice, revokeDevice, sync, ev, saleEvent } from '../lib/pos'

/**
 * E25 · ADR-015 §5 · contrato de sincronización de la caja contra el servidor real:
 *   - reenviar el MISMO lote no duplica pedidos (idempotencia por eventId);
 *   - dos cajas que vendieron la misma unidad sin conexión se aplican las dos
 *     (la sobreventa se marca, no se pierde ninguna venta);
 *   - el cierre de caja calcula esperado y diferencia en el servidor.
 * Requiere E2E_POS_URL y el plan de prueba con `pos`; si no, se salta.
 */
test.describe('POS · sincronización', () => {
  test.skip(!POS_URL, 'Sin E2E_POS_URL: la app de cajas no está levantada.')

  test('reenvío del mismo lote, dos cajas sin conexión y arqueo', async () => {
    const admin = await adminApi()
    const a = await setupPos(admin, 'A')
    test.skip(!a, 'El plan de prueba no incluye punto de venta o no hay sedes.')
    const b = await setupPos(admin, 'B')
    const cajaA = await pairDevice(a!.code)
    const cajaB = await pairDevice(b!.code)

    const boot = await (await cajaA.api.get('/api/pos/bootstrap')).json() as { catalog: Array<{ variantId: number; price: number; stock: number | null; allowBackorder: boolean }>; catalogVersion: string }
    const item = boot.catalog.find((c) => c.price > 0)
    test.skip(!item, 'El catálogo de prueba no tiene productos vendibles.')

    // ── Caja A: abre, vende 2 y reenvía el lote completo (como tras un corte de red).
    const sA = randomUUID()
    const lotA = [
      ev('cash_open', { sessionRef: sA, operatorId: a!.operatorId, openingFloat: 50000 }),
      saleEvent({ prefix: cajaA.device.prefix, seq: 1, sessionRef: sA, operatorId: a!.operatorId, variantId: item!.variantId, price: item!.price, catalogVersion: boot.catalogVersion }),
      saleEvent({ prefix: cajaA.device.prefix, seq: 2, sessionRef: sA, operatorId: a!.operatorId, variantId: item!.variantId, price: item!.price, catalogVersion: boot.catalogVersion }),
    ]
    const first = await sync(cajaA.api, lotA)
    expect(first.map((r) => r.status)).toEqual(['applied', 'applied', 'applied'])
    const again = await sync(cajaA.api, lotA)
    expect(again.map((r) => r.status), 'el reenvío no vuelve a aplicar nada').toEqual(['duplicate', 'duplicate', 'duplicate'])
    expect(again[1].data?.orderNumber).toBe(first[1].data?.orderNumber)

    // ── Caja B vendió la misma unidad sin conexión: se aplica igual (puede quedar marcada).
    const sB = randomUUID()
    const lotB = [
      ev('cash_open', { sessionRef: sB, operatorId: b!.operatorId, openingFloat: 0 }),
      saleEvent({ prefix: cajaB.device.prefix, seq: 1, sessionRef: sB, operatorId: b!.operatorId, variantId: item!.variantId, price: item!.price, catalogVersion: boot.catalogVersion }),
    ]
    const [rA, rB] = await Promise.all([
      sync(cajaA.api, [saleEvent({ prefix: cajaA.device.prefix, seq: 3, sessionRef: sA, operatorId: a!.operatorId, variantId: item!.variantId, price: item!.price, catalogVersion: boot.catalogVersion })]),
      sync(cajaB.api, lotB),
    ])
    expect(rA[0].status).toBe('applied')
    expect(rB.map((r) => r.status)).toEqual(['applied', 'applied'])
    expect(rB[1].data?.orderNumber).not.toBe(rA[0].data?.orderNumber)

    // ── Cierre de caja A con arqueo: base 50.000 + 3 ventas en efectivo.
    const expectedCash = 50000 + 3 * item!.price
    const [close] = await sync(cajaA.api, [ev('cash_close', { sessionRef: sA, operatorId: a!.operatorId, counted: { cash: expectedCash - 1000 } })])
    expect(close.status).toBe('applied')
    expect(Number((close.data?.expected as Record<string, number> | undefined)?.cash)).toBe(expectedCash)
    expect(Number(close.data?.difference)).toBe(-1000)

    // ── Un evento rechazado no bloquea la cola (cajero inexistente).
    const [bad] = await sync(cajaA.api, [ev('cash_open', { sessionRef: randomUUID(), operatorId: 999999999, openingFloat: 0 })])
    expect(bad).toMatchObject({ status: 'rejected' })

    // ── Revocar: la caja deja de sincronizar.
    await revokeDevice(admin, b!.deviceId)
    const after = await cajaB.api.post('/api/pos/sync', { data: { events: [] } })
    expect(after.status()).toBe(403)

    await revokeDevice(admin, a!.deviceId)
    await Promise.all([cajaA.api.dispose(), cajaB.api.dispose(), admin.dispose()])
  })
})
