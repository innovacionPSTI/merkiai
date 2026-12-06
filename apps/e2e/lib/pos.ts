/**
 * E25 · Helpers E2E del punto de venta: crea una caja y un cajero desde el panel,
 * empareja contra la app de cajas y habla su contrato de sincronización.
 * Requiere E2E_POS_URL (p. ej. http://localhost:3003) y el plan con `pos`.
 */
import { request, type APIRequestContext } from '@playwright/test'
import { randomUUID } from 'crypto'

export const POS_URL = process.env.E2E_POS_URL ?? ''
export const POS_PIN = '4826'

export interface PosSetup { deviceId: number; deviceName: string; code: string; locationId: number; operatorId: number; supervisorId: number; operatorName: string }

/** Crea caja + cajero + supervisor y devuelve un código de emparejamiento. null si el plan no incluye POS. */
export async function setupPos(admin: APIRequestContext, label: string): Promise<PosSetup | null> {
  const list = await admin.get('/api/admin/pos/devices')
  if (list.status() === 403 || list.status() === 402) return null
  const { locations } = await list.json() as { locations: Array<{ id: number }> }
  if (!locations.length) return null
  const locationId = locations[0].id
  const deviceName = `E2E ${label} ${Date.now() % 100000}`
  const dev = await admin.post('/api/admin/pos/devices', { data: { locationId, name: deviceName } })
  if (!dev.ok()) return null
  const { device } = await dev.json() as { device: { id: number } }
  const pc = await admin.post(`/api/admin/pos/devices/${device.id}`, { data: { action: 'pairing_code' } })
  const { code } = await pc.json() as { code: string }
  const stamp = Date.now() % 100000
  const operatorName = `Cajero E2E ${stamp}`
  const op = await (await admin.post('/api/admin/pos/operators', { data: { name: operatorName, role: 'cashier', pin: POS_PIN, locationIds: [locationId] } })).json() as { operator: { id: number } }
  const sup = await (await admin.post('/api/admin/pos/operators', { data: { name: `Supervisor E2E ${stamp}`, role: 'supervisor', pin: POS_PIN, locationIds: [locationId] } })).json() as { operator: { id: number } }
  return { deviceId: device.id, deviceName, code, locationId, operatorId: op.operator.id, supervisorId: sup.operator.id, operatorName }
}

export async function revokeDevice(admin: APIRequestContext, deviceId: number) {
  await admin.post(`/api/admin/pos/devices/${deviceId}`, { data: { action: 'revoke' } }).catch(() => undefined)
}

/** Cliente HTTP de una caja emparejada. */
export async function pairDevice(code: string): Promise<{ api: APIRequestContext; device: { prefix: string; locationId: number } }> {
  const anon = await request.newContext({ baseURL: POS_URL, extraHTTPHeaders: { 'merkiai-pos-contract': '1' } })
  const res = await anon.post('/api/pos/pair', { data: { code, appVersion: 'e2e' } })
  if (!res.ok()) throw new Error(`pair → ${res.status()} ${await res.text()}`)
  const d = await res.json() as { token: string; device: { prefix: string; locationId: number } }
  await anon.dispose()
  const api = await request.newContext({ baseURL: POS_URL, extraHTTPHeaders: { 'merkiai-pos-contract': '1', authorization: `Bearer ${d.token}` } })
  return { api, device: d.device }
}

export const ev = (type: string, payload: unknown, eventId = randomUUID()) => ({ eventId, type, occurredAt: new Date().toISOString(), payload })

export async function sync(api: APIRequestContext, events: unknown[]) {
  const res = await api.post('/api/pos/sync', { data: { events } })
  if (!res.ok()) throw new Error(`sync → ${res.status()} ${await res.text()}`)
  return (await res.json() as { results: Array<{ eventId: string; status: string; reason?: string; data?: Record<string, unknown> }> }).results
}

/** Venta simple de una unidad pagada en efectivo. */
export function saleEvent(o: { prefix: string; seq: number; sessionRef: string; operatorId: number; variantId: number; price: number; catalogVersion: string }) {
  return ev('sale', {
    ticket: `${o.prefix}-${String(o.seq).padStart(6, '0')}`, sessionRef: o.sessionRef, operatorId: o.operatorId,
    lines: [{ variantId: o.variantId, name: 'Producto E2E', qty: 1, unitPrice: o.price, listPrice: o.price }],
    discount: 0, tip: 0, tenders: [{ method: 'cash', amount: o.price }], catalogVersion: o.catalogVersion,
  })
}
