import { test, expect } from '@playwright/test'
import { randomUUID } from 'crypto'
import { adminApi } from '../lib/fixtures'
import { POS_URL, setupPos, pairDevice, revokeDevice, sync, ev, saleEvent } from '../lib/pos'

/**
 * E25 · HU-522/523/524 contra el servidor real:
 *   - con «asesor obligatorio», una venta sin asesor se aplica pero queda marcada;
 *   - el panel corrige el asesor con motivo (la marca desaparece y queda auditado);
 *   - metas por sede: guardar, ver el avance y quitar;
 *   - supervisores de sede: alta y baja (solo Admin).
 * Requiere E2E_POS_URL y el plan de prueba con `pos`; si no, se salta.
 */
test.describe('POS · asesores y metas', () => {
  test.skip(!POS_URL, 'Sin E2E_POS_URL: la app de cajas no está levantada.')

  test('venta sin asesor marcada, corrección auditada y metas por sede', async () => {
    const admin = await adminApi()
    const s = await setupPos(admin, 'Asesor')
    test.skip(!s, 'El plan de prueba no incluye punto de venta o no hay sedes.')
    const caja = await pairDevice(s!.code)
    const before = (await (await admin.get('/api/admin/pos/settings')).json() as { settings: { requireSalesperson: boolean } }).settings.requireSalesperson
    try {
      expect((await admin.put('/api/admin/pos/settings', { data: { requireSalesperson: true } })).ok()).toBeTruthy()

      const boot = await (await caja.api.get('/api/pos/bootstrap')).json() as { config: { requireSalesperson?: boolean }; catalog: Array<{ variantId: number; price: number }>; catalogVersion: string }
      expect(boot.config.requireSalesperson, 'la réplica recibe la regla').toBe(true)
      const item = boot.catalog.find((c) => c.price > 0)
      test.skip(!item, 'El catálogo de prueba no tiene productos vendibles.')

      // Venta sin asesor (la caja vieja o sin conexión puede mandarla): se aplica y queda marcada.
      const ref = randomUUID()
      const res = await sync(caja.api, [
        ev('cash_open', { sessionRef: ref, operatorId: s!.operatorId, openingFloat: 0 }),
        saleEvent({ prefix: caja.device.prefix, seq: 1, sessionRef: ref, operatorId: s!.operatorId, variantId: item!.variantId, price: item!.price, catalogVersion: boot.catalogVersion }),
      ])
      expect(res.map((r) => r.status)).toEqual(['applied', 'applied'])

      const sessions = (await (await admin.get('/api/admin/pos/sessions')).json() as { sessions: Array<{ id: number; device_id: number }> }).sessions
      const session = sessions.find((x) => x.device_id === s!.deviceId)
      expect(session, 'el arqueo de la caja aparece en el panel').toBeTruthy()
      const detail = await (await admin.get(`/api/admin/pos/sessions/${session!.id}`)).json() as { sales: Array<{ id: number; flags: string[]; salesperson: string | null }> }
      const sale = detail.sales[0]
      expect(sale.flags).toContain('no_salesperson')

      // Corrección: sin motivo no; con motivo sí, y la marca desaparece.
      expect((await admin.patch(`/api/admin/pos/sales/${sale.id}/salesperson`, { data: { operatorId: s!.supervisorId } })).status()).toBe(400)
      const fix = await admin.patch(`/api/admin/pos/sales/${sale.id}/salesperson`, { data: { operatorId: s!.supervisorId, reason: 'E2E: la atendió el supervisor' } })
      expect(fix.ok(), await fix.text()).toBeTruthy()
      const after = await (await admin.get(`/api/admin/pos/sessions/${session!.id}`)).json() as { sales: Array<{ id: number; flags: string[]; salespersonId: number | null }> }
      const fixed = after.sales.find((x) => x.id === sale.id)!
      expect(fixed.salespersonId).toBe(s!.supervisorId)
      expect(fixed.flags).not.toContain('no_salesperson')

      // Metas por sede: guardar, ver avance y quitar.
      const period = new Date().toISOString().slice(0, 7)
      const put = await admin.put('/api/admin/pos/goals/locations', { data: { locationId: s!.locationId, period, target: 1_000_000 } })
      test.skip(put.status() === 400 && /migraci/i.test(await put.text()), 'Falta la migración 130 en el ambiente.')
      expect(put.ok()).toBeTruthy()
      const goals = await (await admin.get(`/api/admin/pos/goals/locations?period=${period}`)).json() as { rows: Array<{ locationId: number; target: number | null; goalId: number | null; tickets: number }>; scope: unknown }
      const row = goals.rows.find((r) => r.locationId === s!.locationId)!
      expect(row.target).toBe(1_000_000)
      expect(row.tickets).toBeGreaterThanOrEqual(1)
      expect(goals.scope, 'el Admin edita todas las sedes').toBeNull()
      expect((await admin.delete(`/api/admin/pos/goals/locations?id=${row.goalId}`)).ok()).toBeTruthy()

      // Supervisores de sede (HU-524): alta, lista y baja.
      const email = `supervisor-e2e-${Date.now() % 100000}@example.com`
      const sup = await admin.put('/api/admin/pos/supervisors', { data: { email, locationIds: [s!.locationId] } })
      if (sup.ok()) {
        const list = (await (await admin.get('/api/admin/pos/supervisors')).json() as { rows: Array<{ id: number; email: string; locationIds: number[] }> }).rows
        const mine = list.find((r) => r.email === email)!
        expect(mine.locationIds).toEqual([s!.locationId])
        expect((await admin.delete(`/api/admin/pos/supervisors?id=${mine.id}`)).ok()).toBeTruthy()
      } else {
        expect(await sup.text(), 'solo falla si falta la migración 131').toMatch(/131/)
      }
    } finally {
      await admin.put('/api/admin/pos/settings', { data: { requireSalesperson: before } }).catch(() => undefined)
      await revokeDevice(admin, s!.deviceId)
      await Promise.all([caja.api.dispose(), admin.dispose()])
    }
  })
})
