/**
 * E18 · HU-511 · Trazabilidad de inventario: seriales, lotes y vencimientos.
 * Dominio de inventario (HU-197): la caja y el panel la usan por estas funciones,
 * no escriben `stock_serials`, `stock_lots` ni `order_item_traces` directamente.
 */
import type { Db } from '../client'
import { validateLineTrace, normalizeTraceCode, isIsoDate, expiryStatus, type LineTrace, type TrackingMode } from '../pos/domain'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

// ── HU-511 · seriales, lotes y vencimientos ─────────────────────────────────

/** Trazabilidad normalizada de una línea para guardarla en el pedido (null si no trae). */
export function traceOfLine(trace: LineTrace | null | undefined): { serials?: string[]; lot?: string; expiresOn?: string } | null {
  if (!trace) return null
  const serials = (trace.serials ?? []).map((x) => normalizeTraceCode(x)).filter(Boolean) as string[]
  const lot = normalizeTraceCode(trace.lot, 60)
  const out = { ...(serials.length ? { serials: serials.slice(0, 500) } : {}), ...(lot ? { lot } : {}), ...(lot && isIsoDate(trace.expiresOn) ? { expiresOn: trace.expiresOn } : {}) }
  return Object.keys(out).length ? out : null
}

async function trackingModes(db: Db, variantIds: number[]): Promise<Map<number, TrackingMode>> {
  const { data, error } = await t(db).from('product_variants').select('id, tracking').in('id', variantIds)
  if (error) return new Map()
  return new Map(((data ?? []) as Array<{ id: number; tracking: TrackingMode | null }>).filter((r) => r.tracking && r.tracking !== 'none').map((r) => [r.id, r.tracking as TrackingMode]))
}

/**
 * HU-511 · registra qué serial/lote salió en el pedido, marca los seriales como
 * vendidos y devuelve avisos: `trace_missing` (faltó capturar), `serial_reused`
 * (el serial ya estaba vendido) o `lot_expired`. Sin la migración 124 no hace nada.
 */
export async function recordSaleTraces(db: Db, tenantId: string, orderId: number, lines: Array<{ variantId: number; qty: number; trace?: LineTrace | null }>, locationId: number): Promise<string[]> {
  const modes = await trackingModes(db, [...new Set(lines.map((l) => l.variantId))])
  const flags = new Set<string>()
  const today = new Date().toISOString().slice(0, 10)
  for (const l of lines) {
    const mode = modes.get(l.variantId)
    const tr = traceOfLine(l.trace)
    if (mode && validateLineTrace(l.qty, mode, l.trace)) flags.add('trace_missing')
    if (!tr) continue
    for (const serial of tr.serials ?? []) {
      const { data: cur } = await t(db).from('stock_serials').select('id, status').eq('tenant_id', tenantId).eq('variant_id', l.variantId).eq('serial', serial).maybeSingle()
      const c = cur as { id: number; status: string } | null
      if (c?.status === 'sold') flags.add('serial_reused')
      if (c) await t(db).from('stock_serials').update({ status: 'sold', order_id: orderId, sold_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', c.id)
      else await t(db).from('stock_serials').insert({ tenant_id: tenantId, variant_id: l.variantId, serial, status: 'sold', location_id: locationId, order_id: orderId, sold_at: new Date().toISOString() })
      await t(db).from('order_item_traces').upsert({ tenant_id: tenantId, order_id: orderId, variant_id: l.variantId, kind: 'serial', code: serial, qty: 1 }, { onConflict: 'tenant_id,order_id,variant_id,kind,code', ignoreDuplicates: true })
    }
    if (tr.lot) {
      let expires = tr.expiresOn ?? null
      if (!expires) {
        const { data: lot } = await t(db).from('stock_lots').select('expires_on').eq('tenant_id', tenantId).eq('variant_id', l.variantId).eq('lot_code', tr.lot).not('expires_on', 'is', null).limit(1).maybeSingle()
        expires = (lot as { expires_on: string } | null)?.expires_on ?? null
      }
      if (expiryStatus(expires, today) === 'expired') flags.add('lot_expired')
      await t(db).from('order_item_traces').upsert({ tenant_id: tenantId, order_id: orderId, variant_id: l.variantId, kind: 'lot', code: tr.lot, expires_on: expires, qty: l.qty }, { onConflict: 'tenant_id,order_id,variant_id,kind,code', ignoreDuplicates: true })
    }
  }
  return [...flags]
}

/** HU-511 · al devolver, los seriales vendidos de esas variantes vuelven al stock de la sede. */
export async function returnSerials(db: Db, tenantId: string, orderId: number, lines: Array<{ variantId: number; qty: number }> | null, locationId: number): Promise<void> {
  const { data, error } = await t(db).from('stock_serials').select('id, variant_id').eq('tenant_id', tenantId).eq('order_id', orderId).eq('status', 'sold').order('id')
  if (error) return
  const rows = (data ?? []) as Array<{ id: number; variant_id: number }>
  const left = lines ? new Map(lines.map((l) => [l.variantId, Math.floor(l.qty)])) : null
  for (const r of rows) {
    if (left) { const n = left.get(r.variant_id) ?? 0; if (n <= 0) continue; left.set(r.variant_id, n - 1) }
    await t(db).from('stock_serials').update({ status: 'returned', location_id: locationId, updated_at: new Date().toISOString() }).eq('id', r.id)
  }
}

/** HU-511 · registra lote/vencimiento y seriales que llegan en una recepción. */
export async function recordReceiveTraces(db: Db, tenantId: string, lines: Array<{ variantId: number; qty: number; trace?: LineTrace | null }>, locationId: number): Promise<number> {
  let n = 0
  for (const l of lines) {
    const tr = traceOfLine(l.trace)
    if (!tr) continue
    if (tr.lot) {
      const { data: cur, error } = await t(db).from('stock_lots').select('id, received_qty').eq('tenant_id', tenantId).eq('variant_id', l.variantId).eq('lot_code', tr.lot).eq('location_id', locationId).maybeSingle()
      if (error) return n
      const c = cur as { id: number; received_qty: number } | null
      if (c) await t(db).from('stock_lots').update({ received_qty: Number(c.received_qty) + l.qty, ...(tr.expiresOn ? { expires_on: tr.expiresOn } : {}), updated_at: new Date().toISOString() }).eq('id', c.id)
      else await t(db).from('stock_lots').insert({ tenant_id: tenantId, variant_id: l.variantId, lot_code: tr.lot, expires_on: tr.expiresOn ?? null, location_id: locationId, received_qty: l.qty })
      n++
    }
    for (const serial of tr.serials ?? []) {
      const { error } = await t(db).from('stock_serials').upsert({ tenant_id: tenantId, variant_id: l.variantId, serial, status: 'in_stock', location_id: locationId, order_id: null, updated_at: new Date().toISOString() }, { onConflict: 'tenant_id,variant_id,serial' })
      if (error) return n
      n++
    }
  }
  return n
}

export interface TraceHit { kind: 'serial' | 'lot'; code: string; variantId: number; productName: string | null; orderNumber: string | null; orderDate: string | null; customerName: string | null; expiresOn: string | null; qty: number; status?: string | null; location?: string | null }

/** HU-511 · busca un serial o lote: en qué pedidos salió (garantía) y su estado en inventario. */
export async function findTrace(db: Db, tenantId: string, code: string): Promise<TraceHit[]> {
  const c = normalizeTraceCode(code)
  if (!c) return []
  const [{ data: traces, error }, { data: serials }, { data: lots }] = await Promise.all([
    t(db).from('order_item_traces').select('kind, code, variant_id, expires_on, qty, order:orders(order_number, created_at, customer_name, items)').eq('tenant_id', tenantId).eq('code', c).limit(100),
    t(db).from('stock_serials').select('serial, variant_id, status, location:locations(name)').eq('tenant_id', tenantId).eq('serial', c).limit(20),
    t(db).from('stock_lots').select('lot_code, variant_id, expires_on, received_qty, location:locations(name)').eq('tenant_id', tenantId).eq('lot_code', c).limit(50),
  ])
  if (error) throw new Error(error.message)
  const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null)
  const out: TraceHit[] = []
  for (const r of (traces ?? []) as Array<{ kind: 'serial' | 'lot'; code: string; variant_id: number; expires_on: string | null; qty: number; order: unknown }>) {
    const o = one(r.order as { order_number: string; created_at: string; customer_name: string; items: Array<{ variant_id: number; product_name?: string }> } | null)
    out.push({ kind: r.kind, code: r.code, variantId: r.variant_id, productName: o?.items?.find((i) => i.variant_id === r.variant_id)?.product_name ?? null, orderNumber: o?.order_number ?? null, orderDate: o?.created_at ?? null, customerName: o?.customer_name ?? null, expiresOn: r.expires_on, qty: Number(r.qty) })
  }
  for (const s of (serials ?? []) as Array<{ serial: string; variant_id: number; status: string; location: unknown }>) {
    out.push({ kind: 'serial', code: s.serial, variantId: s.variant_id, productName: null, orderNumber: null, orderDate: null, customerName: null, expiresOn: null, qty: 1, status: s.status, location: one(s.location as { name: string } | null)?.name ?? null })
  }
  for (const l of (lots ?? []) as Array<{ lot_code: string; variant_id: number; expires_on: string | null; received_qty: number; location: unknown }>) {
    out.push({ kind: 'lot', code: l.lot_code, variantId: l.variant_id, productName: null, orderNumber: null, orderDate: null, customerName: null, expiresOn: l.expires_on, qty: Number(l.received_qty), status: 'received', location: one(l.location as { name: string } | null)?.name ?? null })
  }
  return out
}

/** HU-511 · lotes que vencen hasta `until` (incluye vencidos), con su sede y producto. */
export async function listExpiringLots(db: Db, tenantId: string, until: string): Promise<Array<{ lotCode: string; variantId: number; productName: string | null; expiresOn: string; location: string | null; receivedQty: number }>> {
  const { data, error } = await t(db).from('stock_lots').select('lot_code, variant_id, expires_on, received_qty, location:locations(name), variant:product_variants(product:products(name))')
    .eq('tenant_id', tenantId).not('expires_on', 'is', null).lte('expires_on', until).order('expires_on').limit(500)
  if (error) throw new Error(error.message)
  const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null)
  return ((data ?? []) as Array<{ lot_code: string; variant_id: number; expires_on: string; received_qty: number; location: unknown; variant: unknown }>).map((r) => ({
    lotCode: r.lot_code, variantId: r.variant_id, expiresOn: r.expires_on, receivedQty: Number(r.received_qty),
    location: one(r.location as { name: string } | null)?.name ?? null,
    productName: one(one(r.variant as { product: { name: string } | Array<{ name: string }> } | null)?.product ?? null)?.name ?? null,
  }))
}

